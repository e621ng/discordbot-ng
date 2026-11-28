import { Client, DiscordAPIError, GuildBasedChannel, GuildTextBasedChannel, RateLimitError, RESTJSONErrorCodes } from 'discord.js';
import { Database } from '../shared/Database';
import { msToHuman } from './ms-to-human';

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

export async function setChannelName(context: Client, channelId: string, name: string) {
  try {
    const channel = await context.channels.fetch(channelId) as GuildTextBasedChannel;
    await channel.setName(name);
  } catch (error: Error | any) {
    if (error instanceof DiscordAPIError) {
      switch (error.code) {
        case RESTJSONErrorCodes.MissingAccess: throw new Error(`I don't have access to <#${channelId}>.`, { cause: error });
        case RESTJSONErrorCodes.UnknownChannel: throw new Error(`\`${channelId}\` is not a valid channel.`, { cause: error });
        case RESTJSONErrorCodes.MissingPermissions: throw new Error(`I don't have permissions to set the name for <#${channelId}>.`, { cause: error });
      }
    }

    if (error instanceof RateLimitError) throw new Error(`I am currently ratelimited from editing <#${channelId}>.\nTry again in ${msToHuman(error.retryAfter)}.`, { cause: error });

    throw error;
  }
}