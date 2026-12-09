import { Client, DiscordAPIError, GuildTextBasedChannel, RESTJSONErrorCodes } from 'discord.js';
import { Database } from '../shared/Database';
import { SetSeverity, tryFetchChannel } from '.';

export async function tryReportEvidence(context: Client<boolean>, guildId: string, channelId: string, messageId: string) {
  try {
    const settings = await Database.getOrCreateSettings(guildId);
    if (!settings.moderator_channel_id) return;

    const channel = await tryFetchChannel(context, guildId, channelId) as GuildTextBasedChannel;
    const message = await channel.messages.fetch(messageId);

    const moderatorChannel = await tryFetchChannel(context, guildId, settings.moderator_channel_id);
    if (!moderatorChannel || !moderatorChannel.isSendable()) return;

    await message.forward(settings.moderator_channel_id);
    await moderatorChannel.send({
      embeds: [{
        ...SetSeverity('success'),
        description: `<@${message.author.id}> poked the lobster!`,
      }],
    });
  } catch (error: Error | any) {
    if (error instanceof DiscordAPIError) {
      switch (error.code) {
        case RESTJSONErrorCodes.MissingPermissions: throw new Error("I don't have permission to send the evidence to the configured moderator channel.", { cause: error });
        case RESTJSONErrorCodes.UnknownMessage: throw new Error(`I was unable to fetch the message with ID: \`${messageId}\`.`, { cause: error });
      }
    }

    throw error;
  }
}