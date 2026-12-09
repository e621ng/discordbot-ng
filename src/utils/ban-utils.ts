import { Client, DiscordAPIError, RESTJSONErrorCodes } from 'discord.js';
import { Database } from '../shared/Database';
import { config } from '../config';

export async function checkExpiredBans(client: Client) {
  const guild = await client.guilds.fetch(config.DISCORD_GUILD_ID!);

  if (!guild) return;

  const date = new Date();

  for (const ban of await Database.getExpiredBans(date)) {
    try {
      await guild.bans.remove(ban.user_id, 'Ban expired.');
    } catch (e) {
      console.error(`Error unbanning user: ${ban.user_id}`, e);
    }
  }

  await Database.pruneExpiredBans(date);
}

export async function trySoftban(context: Client<boolean>, guildId: string, userId: string, reason: string = 'Softbanned.', cleanup: number = 0) {
  try {
    const guild = await context.guilds.fetch(guildId);

    await guild.bans.create(userId, {
      reason: reason,
      deleteMessageSeconds: cleanup
    });

    await guild.bans.remove(userId, reason);
  } catch (error: Error | any) {
    if (error instanceof DiscordAPIError) {
      switch (error.code) {
        case RESTJSONErrorCodes.UnknownGuild: throw new Error(`I can't fetch server with ID \`${guildId}\`.`, { cause: error });
        case RESTJSONErrorCodes.MissingPermissions: throw new Error(`I don't have permission to ban <@${userId}>.`, { cause: error });
        case RESTJSONErrorCodes.UnknownBan: throw new Error(`<@${userId}> doesn't have any active bans.`, { cause: error });
        case RESTJSONErrorCodes.UserBannedFromThisGuild: throw new Error(`<@${userId}> is already banned.`, { cause: error });
      }
    }

    throw new Error('An unknown error occured while trying to process the softban.', { cause: error });
  }
}