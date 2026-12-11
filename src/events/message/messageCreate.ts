import { Client, DiscordAPIError, Guild, RESTJSONErrorCodes } from 'discord.js';
import { config } from '../../config';
import { Database } from '../../shared/Database';
import { Event } from '../../types';
import { ALLOWED_MIMETYPES, blacklistIfNecessary, calculateMD5FromURL, getE621PostByMd5, getPostUrl, md5Regex, Message, regexTesters, SetSeverity, tryFetchChannel, tryReportEvidence, trySoftban, uniqueRegexMatches } from '../../utils';

// TODO: Once commands have been converted to classes, this will receive
// its own file and event handler to avoid blocking the main handler.
async function handleHoneypot(context: Client<boolean>, message: Message): Promise<boolean> {
  if (!message.inGuild()) return false;

  const settings = await Database.getOrCreateSettings(message.guildId);
  if (!settings.honeypot_channel_id || message.channelId !== settings.honeypot_channel_id) return false;

  let guild: Guild;
  try {
    guild = await context.guilds.fetch(message.guildId);
    const member = await guild.members.fetch(message.author.id);
    const immuneRoles = await Database.getGuildArraySetting('honeypot_role_ids', message.guildId);
    if (!member.bannable || immuneRoles.some(roleId => member.roles.cache.has(roleId))) return true;
  } catch (error: Error | any) {
    if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMember) return true;

    console.log('An error occurred while checking a honeypot member: ', error);
    await notifyModerators(context, message, false, `I was unable to check ${message.author}. Please review their message in <#${settings.honeypot_channel_id}>.`);
    return true;
  }

  // Reporting is best-effort: it must happen before the ban (the ban deletes the message),
  // but a failure here must never prevent the softban.
  let reported = false;
  let reportError: Error | undefined;
  try {
    reported = await tryReportEvidence(context, message);
  } catch (error: Error | any) {
    console.log('An error occurred while reporting honeypot evidence: ', error);
    reportError = error;
  }

  try {
    // Delete messages from the last 15 seconds. This does an okay job at cleanup.
    await trySoftban(guild, message.author.id, 'Triggered honeypot.', 15);
    if (reportError) await notifyModerators(context, message, reported, `I softbanned ${message.author}, but couldn't report the evidence: ${reportError.message}`);
  } catch (error: Error | any) {
    console.log('An error occurred while softbanning a honeypot user: ', error);
    await notifyModerators(context, message, reported, `${error.message} Please review ${message.author}'s message in <#${settings.honeypot_channel_id}>.`);
  }

  return true;
}

/** Sends an error embed to the moderator channel, forwarding the message first if it wasn't already. */
async function notifyModerators(context: Client<boolean>, message: Message<true>, alreadyForwarded: boolean, description: string) {
  try {
    const settings = await Database.getOrCreateSettings(message.guildId);
    if (!settings.moderator_channel_id) return;

    const modChannel = await tryFetchChannel(context, message.guildId, settings.moderator_channel_id);
    if (!modChannel || !modChannel.isSendable()) return;

    if (!alreadyForwarded) await message.forward(modChannel.id).catch(() => null);
    await modChannel.send({
      embeds: [{
        ...SetSeverity('error'),
        title: 'Honeypot | Error',
        description,
      }],
    });
  } catch (error: Error | any) {
    console.log('An error occurred while trying to send a mod notification: ', error);
  }
}

class MessageCreateEvent implements Event<Client, 'messageCreate'> {
  event = 'messageCreate' as const;

  async execute(context: Client<boolean>, message: Message): Promise<void> {
    if (message.author.bot) return;
    if (await handleHoneypot(context, message)) return; // If true, don't bother handling the message.

    if (message.inGuild()) await Database.putMessage(message);

    const responses: string[] = [];

    for (const test of regexTesters) {
      if (config.DEV_MODE && !test.runInDev) continue;

      const hasMatches = test.regex.test(message.content);
      test.regex.lastIndex = 0;

      if (hasMatches) {
        const matches: RegExpExecArray[] = [];
        let match: RegExpExecArray | null;

        while ((match = test.regex.exec(message.content)) != null) {
          matches.push(match);
        }
        test.regex.lastIndex = 0;

        const response = await test.handler(message, matches.filter(uniqueRegexMatches));

        if (response === false) return;

        if (response !== true) responses.push(response as string);
      }
    }

    for (const attachment of message.attachments.values()) {
      const match = md5Regex.exec(attachment.name);
      md5Regex.lastIndex = 0;

      const md5s: string[] = [];

      if (match) md5s.push(match[1]);
      else if (ALLOWED_MIMETYPES.includes(attachment.contentType!)) {
        const md5Data = await calculateMD5FromURL(attachment.url);
        if (!md5Data) continue;
        md5s.push(md5Data.correctedFileMD5, md5Data.originalFileMD5);
      }

      if (md5s.length == 0) continue;

      for (const md5 of md5s) {
        const post = await getE621PostByMd5(md5, false);

        if (post) {
          if (await blacklistIfNecessary(message, [post])) return;

          responses.push(`<${getPostUrl(post)}>`);

          continue;
        }
      }
    }

    if (responses.length > 0) {
      await message.reply(responses.join('\n'));
    }
  }
}

export default new MessageCreateEvent();
