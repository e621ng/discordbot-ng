import { Client, DiscordAPIError, GuildBasedChannel, RESTJSONErrorCodes } from 'discord.js';
import { Database } from '../shared/Database';

export async function channelIsInStaffCategory(channel: GuildBasedChannel) {
  if (!channel.guildId || !channel.parentId) return false;

  const staffCategories = await Database.getGuildArraySetting('staff_categories', channel.guildId);

  const parentChannel = await channel.guild.channels.fetch(channel.parentId);

  return parentChannel?.parentId ? staffCategories.includes(parentChannel.parentId) : staffCategories.includes(channel.parentId);
}

export async function channelIsSafe(channel: GuildBasedChannel) {
  if (!channel.guildId) return false;

  const safeChannels = await Database.getGuildArraySetting('safe_channels', channel.guildId);

  return safeChannels.includes(channel.id);
}

export async function channelIgnoresLinks(channel: GuildBasedChannel) {
  if (!channel.guildId) return false;

  const linkSkipChannels = await Database.getGuildArraySetting('link_skip_channels', channel.guildId);

  return linkSkipChannels.includes(channel.id) || channel.parentId ? linkSkipChannels.includes(channel.parentId!) : false;
}

export async function tryFetchChannel(context: Client<boolean>, guildId: string, channelId: string) {
  try {
    const guild = await context.guilds.fetch(guildId);
    return await guild.channels.fetch(channelId);
  } catch (error: Error | any) {
    if (error instanceof DiscordAPIError) {
      switch (error.code) {
        case RESTJSONErrorCodes.MissingAccess: throw new Error(`I don't have permission to view the channel with ID: \`${channelId}\`.`, { cause: error });
        case RESTJSONErrorCodes.UnknownGuild: throw new Error(`I'm unable to fetch the guild with ID: \`${guildId}\`.`, { cause: error });
        case RESTJSONErrorCodes.UnknownChannel: throw new Error(`I'm unable to fetch the channel with ID: \`${channelId}\`.`, { cause: error });
      }
    }

    throw error;
  }
}
