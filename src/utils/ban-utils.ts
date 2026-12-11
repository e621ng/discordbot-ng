import { Client, DiscordAPIError, Guild, RESTJSONErrorCodes } from 'discord.js';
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

/**
 * Bans and immediately unbans a user, deleting their recent messages.
 * Throws an Error with a moderator-readable message on failure. If the ban
 * succeeds but the unban fails, the message says the user is still banned.
 */
export async function trySoftban(guild: Guild, userId: string, reason: string = 'Softbanned.', cleanup: number = 0) {
  try {
    await guild.bans.create(userId, { reason, deleteMessageSeconds: cleanup });
  } catch (error: Error | any) {
    if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.MissingPermissions) {
      throw new Error(`I don't have permission to ban <@${userId}>.`, { cause: error });
    }

    throw new Error(`An unknown error occurred while trying to ban <@${userId}>.`, { cause: error });
  }

  try {
    await guild.bans.remove(userId, reason);
  } catch (error: Error | any) {
    throw new Error(`<@${userId}> was banned, but I couldn't remove the ban. They are **still banned** and need to be unbanned manually.`, { cause: error });
  }
}
