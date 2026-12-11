import { Client, DiscordAPIError, RESTJSONErrorCodes } from 'discord.js';
import { Database } from '../shared/Database';
import { tryFetchChannel } from './channel-utils';
import { SetSeverity } from './embed-utils';
import { Message } from './message-handler-utils';

/**
 * Forwards a honeypot message to the configured moderator channel.
 * Returns false if no usable moderator channel is configured.
 * Throws an Error with a moderator-readable message on failure.
 */
export async function tryReportEvidence(context: Client<boolean>, message: Message<true>): Promise<boolean> {
  const settings = await Database.getOrCreateSettings(message.guildId);
  if (!settings.moderator_channel_id) return false;

  const moderatorChannel = await tryFetchChannel(context, message.guildId, settings.moderator_channel_id);
  if (!moderatorChannel || !moderatorChannel.isSendable()) return false;

  try {
    await message.forward(moderatorChannel.id);
    await moderatorChannel.send({
      embeds: [{
        ...SetSeverity('info'),
        description: `<@${message.author.id}> poked the lobster!`,
      }],
    });
  } catch (error: Error | any) {
    if (error instanceof DiscordAPIError) {
      switch (error.code) {
        case RESTJSONErrorCodes.MissingAccess:
        case RESTJSONErrorCodes.MissingPermissions:
          throw new Error("I don't have permission to send the evidence to the configured moderator channel.", { cause: error });
        case RESTJSONErrorCodes.UnknownMessage:
          throw new Error(`The honeypot message \`${message.id}\` was deleted before I could forward it.`, { cause: error });
      }
    }

    throw error;
  }

  return true;
}
