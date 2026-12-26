import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import SQLiteDB from 'better-sqlite3';
import { AppealMessage, Ban, GithubUserMapping, GuildArraySetting, GuildSettings, KnowledgebaseItem, LoggedMessage, Note, PrivateHelpTicket, RoleButton, TicketMessage, TicketPhrase } from '../types';
import { deserializeMessage, Message, serializeMessage, wait } from '../utils';
import { Encrypter } from './Encrypter';

type Migration = {
  id: number;
  name: string;
  up: string;
  down: string;
};

type MigrationRecord = Pick<Migration, 'id' | 'name'>;

function toSqliteDate(date: Date): string {
  return date.toISOString().replace('T', ' ').replace('Z', '');
}

function readMigrations(migrationsPath: string): Migration[] {
  const files = readdirSync(migrationsPath, { withFileTypes: true })
    .filter(file => file.isFile())
    .map(file => file.name.match(/^(\d+)-(.+)\.sql$/))
    .filter((match): match is RegExpMatchArray => match !== null)
    .map(match => ({
      id: Number(match[1]),
      name: match[2],
      filename: match[0]
    }))
    .sort((a, b) => a.id - b.id);

  if (!files.length) {
    throw new Error(`No migration files found in '${migrationsPath}'.`);
  }

  const seenIds = new Set<number>();
  return files.map((file) => {
    if (!Number.isSafeInteger(file.id) || file.id < 1 || seenIds.has(file.id)) {
      throw new Error(`Invalid or duplicate migration id ${file.id} in '${file.filename}'.`);
    }
    seenIds.add(file.id);

    const contents = readFileSync(path.join(migrationsPath, file.filename), 'utf-8');
    const sections = contents.split(/^--\s*Down\s*$/im);
    if (sections.length !== 2 || !sections[0].trim()) {
      throw new Error(`Migration '${file.filename}' must contain an Up section and one Down marker.`);
    }

    return {
      id: file.id,
      name: file.name,
      up: sections[0].trim(),
      down: sections[1].trim()
    };
  });
}

export const enum PrivateHelpTicketStatus {
  OPEN = 0,
  CLOSED = 1
}

export class Database {
  private static db: SQLiteDB.Database;
  private static settings: Map<string, GuildSettings> = new Map();

  static open(file: string): void {
    if (Database.db) return;

    console.log('Opening SQLite database');

    Database.db = new SQLiteDB(file);
    Database.db.pragma('foreign_keys = OFF');

    console.log('SQLite database opened');

    Database.ensure();
    Database.migrate();
  }

  private static ensure() {
    const schema = readFileSync(path.join(__dirname, '..', '..', 'sql', 'structure.sql'), { encoding: 'utf-8' });
    Database.db.exec(schema);
    console.log('SQLite database ensured');
  }

  private static migrate() {
    console.log('Starting database migrations');

    const migrationsPath = path.join(__dirname, '..', '..', 'sql', 'migrations');
    const migrations = readMigrations(migrationsPath);

    Database.db.exec(`
      CREATE TABLE IF NOT EXISTS migrations (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        up TEXT NOT NULL,
        down TEXT NOT NULL
      )
    `);

    const applied = Database.db.prepare('SELECT id, name FROM migrations ORDER BY id').all() as MigrationRecord[];
    const byId = new Map<number, Migration>();
    for (const migration of migrations) {
      if (byId.has(migration.id)) throw new Error(`Duplicate migration id ${migration.id}.`);
      byId.set(migration.id, migration);
    }

    for (const migration of applied) {
      const file = byId.get(migration.id);
      if (!file || file.name !== migration.name) throw new Error(`Applied migration ${migration.id} is missing or has been renamed.`);
    }

    const appliedIds = new Set(applied.map(migration => migration.id));
    const lastAppliedId = Math.max(0, ...appliedIds);

    for (const migration of migrations) {
      if (migration.id <= lastAppliedId && !appliedIds.has(migration.id)) throw new Error(`Migration ${migration.id} is missing from the applied migration history.`);
    }

    const apply = Database.db.transaction((migration: Migration) => {
      Database.db.exec(migration.up);

      Database.db.prepare('INSERT INTO migrations (id, name, up, down) VALUES (?, ?, ?, ?)')
        .run(migration.id, migration.name, migration.up, migration.down);
    });

    for (const migration of migrations) {
      if (appliedIds.has(migration.id)) continue;
      apply(migration);
    }

    console.log('Database migrations ran');
  }

  //#region WHOIS

  static getE621Ids(discordId: string): number[] {
    const ids = Database.db.prepare('SELECT DISTINCT user_id FROM discord_names WHERE discord_id_hash = ?').all(Encrypter.hash(discordId)) as { user_id: number }[];

    return ids.map(r => r.user_id);
  }

  static getDiscordIds(e621Id: string | number): string[] {
    // Perhaps this would be better and then we can return all the data: SELECT * FROM (SELECT * FROM discord_names WHERE user_id = ?  ORDER BY id DESC) GROUP BY discord_id;
    const ids = Database.db.prepare('SELECT discord_id FROM discord_names WHERE user_id = ? GROUP BY discord_id_hash').all(e621Id) as { discord_id: string }[];

    return ids.map(r => Encrypter.decrypt(r.discord_id));
  }

  static putUser(id: number, user: { id: string, username: string }) {
    Database.db.prepare('INSERT INTO discord_names(user_id, discord_id, discord_id_hash, discord_username, discord_username_hash) VALUES (?, ?, ?, ?, ?)').run(id, Encrypter.encrypt(user.id), Encrypter.hash(user.id), Encrypter.encrypt(user.username), Encrypter.hash(user.username));
  }

  static removeUser(id: number, discordId: string) {
    Database.db.prepare('DELETE from discord_names WHERE user_id = ? AND discord_id_hash = ?').run(id, Encrypter.hash(discordId));
  }

  //#endregion

  //#region Guild Settings

  static getOrCreateSettings(guildId: string): GuildSettings {
    const localStore = this.settings.get(guildId);
    if (localStore) return localStore;

    Database.db.prepare('INSERT OR IGNORE INTO settings (guild_id) VALUES (?)').run(guildId);
    const store = Database.db.prepare('SELECT * FROM settings WHERE guild_id = ?').get(guildId) as GuildSettings;

    this.settings.set(guildId, store);
    return store;
  }

  static updateSettings(guildId: string, key: Exclude<keyof GuildSettings, 'guild_id'>, value: string | null) {
    Database.db.prepare(`UPDATE settings SET ${key} = ? WHERE guild_id = ?`).run(value, guildId);
    this.settings.delete(guildId);
  }

  static getGuildArraySetting(setting: GuildArraySetting, guildId: string): string[] {
    const settings = Database.getOrCreateSettings(guildId);

    if (!settings[setting]) return [];
    return settings[setting].split(',');
  }

  static putGuildArraySetting(setting: GuildArraySetting, guildId: string, value: string) {
    const values = Database.getGuildArraySetting(setting, guildId);
    if (!values.includes(value)) values.push(value);

    Database.updateSettings(guildId, setting, values.join(','));
  }

  static removeGuildArraySetting(setting: GuildArraySetting, guildId: string, value: string): boolean {
    const values = Database.getGuildArraySetting(setting, guildId);

    const index = values.indexOf(value);
    if (index === -1) return false;

    values.splice(index, 1);

    Database.updateSettings(guildId, setting, values.join(','));
    return true;
  }

  //#endregion

  //#region Message Logs

  static putMessage(message: Message): boolean {
    try {
      const serializedMessage = serializeMessage(message);

      Database.db.prepare(`
        INSERT INTO messages (id, id_hash, author_id, author_id_hash, author_name, channel_id, attachments, stickers, content) VALUES
        (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(...serializedMessage);

      return true;
    } catch (e) {
      console.error(e);
      return false;
    }
  }

  static getMessage(id: string): LoggedMessage | null {
    const data = Database.db.prepare('SELECT * FROM messages WHERE id_hash = ?').get(Encrypter.hash(id)) as LoggedMessage | undefined;

    if (!data) return null;

    return deserializeMessage(data);
  }

  static async getMessageWithRetry(id: string, retries = 5, delay = 500): Promise<LoggedMessage | null> {
    let tried = 0;
    while (tried < retries) {
      tried++;
      const message = Database.getMessage(id);

      if (message) return message;

      await wait(delay);
    }

    return null;
  }

  static removeMessage(id: string) {
    Database.db.prepare('DELETE from messages WHERE id_hash = ?').run(Encrypter.hash(id));
  }

  static pruneOldMessages() {
    Database.db.prepare("DELETE from messages WHERE datetime(timestamp) < datetime('now', '-28 days')").run();
  }

  static purgeMessagesFrom(id: string): number {
    const response = Database.db.prepare('DELETE from messages WHERE author_id_hash = ?').run(Encrypter.hash(id));
    return response.changes ?? 0;
  }

  //#endregion

  //#region Tickets

  static putTicket(ticketId: number, messageId: string) {
    Database.db.prepare('INSERT INTO tickets(id, message_id) VALUES (?, ?)').run(ticketId, messageId);
  }

  static updateTicketMessageId(ticketId: number, messageId: string) {
    Database.db.prepare('UPDATE tickets SET message_id = ? WHERE id = ?').run(messageId, ticketId);
  }

  static putTicketOrUpdate(ticketId: number, messageId: string) {
    if (Database.getTicketMessageId(ticketId)) {
      Database.updateTicketMessageId(ticketId, messageId);
    } else {
      Database.putTicket(ticketId, messageId);
    }
  }

  static removeTicket(ticketId: number) {
    Database.db.prepare('DELETE from tickets WHERE id = ?').run(ticketId);
  }

  static getTicketMessageId(ticketId: number): string | undefined {
    const ticket = Database.db.prepare('SELECT message_id FROM tickets WHERE id = ?').get(ticketId) as Pick<TicketMessage, 'message_id'> | undefined;
    return ticket?.message_id;
  }

  static putTicketPhrase(userId: string, phrase: string) {
    Database.db.prepare('INSERT INTO ticket_phrases(user_id, user_id_hash, phrase) VALUES (?, ?, ?)').run(Encrypter.encrypt(userId), Encrypter.hash(userId), phrase);
  }

  static getTicketPhrase(id: number): TicketPhrase | undefined {
    const data = Database.db.prepare('SELECT * FROM ticket_phrases WHERE id = ?').get(id) as TicketPhrase | undefined;
    return data ? {
      ...data,
      user_id: Encrypter.decrypt(data.user_id)
    } : undefined;
  }

  static removeTicketPhrase(id: number) {
    Database.db.prepare('DELETE from ticket_phrases WHERE id = ?').run(id);
  }

  static removeAllTicketPhrasesFor(id: string): number {
    return Database.db.prepare('DELETE from ticket_phrases WHERE user_id_hash = ?').run(Encrypter.hash(id)).changes;
  }

  static getTicketPhrasesFor(id: string): TicketPhrase[] {
    const data = Database.db.prepare('SELECT * from ticket_phrases WHERE user_id_hash = ?').all(Encrypter.hash(id)) as TicketPhrase[];
    return data.map((ticketPhrase) => {
      return {
        ...ticketPhrase,
        user_id: Encrypter.decrypt(ticketPhrase.user_id)
      };
    });
  }

  static getAllTicketPhrases(cb: (ticketPhrase: TicketPhrase) => void) {
    for (const ticketPhrase of Database.db.prepare('SELECT * from ticket_phrases').iterate() as IterableIterator<TicketPhrase>) {
      cb({
        ...ticketPhrase,
        user_id: Encrypter.decrypt(ticketPhrase.user_id)
      });
    }
  }

  //#endregion

  //#region Appeals

  static putAppeal(appealId: number, messageId: string) {
    Database.db.prepare('INSERT INTO appeals(id, message_id) VALUES (?, ?)').run(appealId, messageId);
  }

  static updateAppealMessageId(appealId: number, messageId: string) {
    Database.db.prepare('UPDATE appeals SET message_id = ? WHERE id = ?').run(messageId, appealId);
  }

  static putAppealOrUpdate(ticketId: number, messageId: string) {
    if (Database.getAppealMessageId(ticketId)) {
      Database.updateAppealMessageId(ticketId, messageId);
    } else {
      Database.putAppeal(ticketId, messageId);
    }
  }

  static removeAppeal(appealId: number) {
    Database.db.prepare('DELETE from appeals WHERE id = ?').run(appealId);
  }

  static getAppealMessageId(appealId: number): string | undefined {
    const appeal = Database.db.prepare('SELECT message_id FROM appeals WHERE id = ?').get(appealId) as Pick<AppealMessage, 'message_id'> | undefined;
    return appeal?.message_id;
  }

  //#endregion

  //#region Notes

  static putNote(userId: string, reason: string, modId: string) {
    Database.db.prepare('INSERT INTO notes(user_id, user_id_hash, reason, mod_id) VALUES (?, ?, ?, ?)').run(Encrypter.encrypt(userId), Encrypter.hash(userId), reason, Encrypter.encrypt(modId));
  }

  static editNote(id: number, oldReason: string, newReason: string, modId: string) {
    const updateResponse = Database.db.prepare('UPDATE notes SET reason = ?, mod_id = ? WHERE id = ?').run(newReason, Encrypter.encrypt(modId), id);
    if (!updateResponse.changes || updateResponse.changes === 0) throw new Error('An error occured while trying to update the note reason.');
    const insertResponse = Database.db.prepare('INSERT INTO note_edits(note_id, mod_id, previous_reason) VALUES (?, ?, ?)').run(id, Encrypter.encrypt(modId), oldReason);
    if (!insertResponse.changes || insertResponse.changes === 0) throw new Error('An error occured while trying to insert the note edit.');
  }

  static removeNote(id: number) {
    Database.db.prepare('DELETE from notes WHERE id = ?').run(id);
  }

  static getNotes(userId: string): Note[] {
    const data = Database.db.prepare('SELECT * from notes WHERE user_id_hash = ?').all(Encrypter.hash(userId)) as Note[];
    return data.map((note) => {
      return {
        ...note,
        user_id: Encrypter.decrypt(note.user_id),
        mod_id: Encrypter.decrypt(note.mod_id)
      };
    });
  }

  //#endregion

  //#region Bans

  static putBan(userId: string, expiresAt: Date | null, fullBan = false) {
    Database.db.prepare('INSERT INTO bans(user_id, user_id_hash, expires, expires_at, full_ban) VALUES (?, ?, ?, ?, ?)').run(Encrypter.encrypt(userId), Encrypter.hash(userId), expiresAt != null ? 1 : 0, expiresAt ? expiresAt.getTime() : null, Number(fullBan));
  }

  static getBan(userId: string): Ban | undefined {
    const data = Database.db.prepare('SELECT * from bans WHERE user_id_hash = ? ORDER BY id DESC').get(Encrypter.hash(userId)) as Ban | undefined;
    return data ? {
      ...data,
      user_id: Encrypter.decrypt(data.user_id)
    } : undefined;
  }

  static getExpiredBans(date: Date): Ban[] {
    const data = Database.db.prepare('SELECT * from bans WHERE expires = 1 AND expires_at <= ?').all(date.getTime()) as Ban[];
    return data.map((ban) => {
      return {
        ...ban,
        user_id: Encrypter.decrypt(ban.user_id)
      };
    });
  }

  static pruneExpiredBans(date: Date) {
    Database.db.prepare('DELETE from bans WHERE expires = 1 AND expires_at <= ?').run(toSqliteDate(date));
  }

  static removeBan(userId: string) {
    Database.db.prepare('DELETE from bans WHERE user_id_hash = ?').run(Encrypter.hash(userId));
  }

  //#endregion

  //# GitHub User Mapping

  // github_user_mapping
  static putGithubUserMapping(discordId: string, githubUsername: string): number {
    const response = Database.db.prepare('INSERT INTO github_user_mapping(discord_id, discord_id_hash, github_username) VALUES (?, ?, ?)').run(Encrypter.encrypt(discordId), Encrypter.hash(discordId), githubUsername);
    return response.changes ?? 0;
  }

  static getDiscordIdFromGithub(githubUsername: string): string | null {
    const mapping = Database.db.prepare('SELECT discord_id FROM github_user_mapping WHERE github_username = ?').get(githubUsername) as Pick<GithubUserMapping, 'discord_id'> | undefined;

    return mapping?.discord_id ? Encrypter.decrypt(mapping.discord_id) : null;
  }

  static getGithubFromDiscordId(discordId: string): string | null {
    const mapping = Database.db.prepare('SELECT github_username FROM github_user_mapping WHERE discord_id_hash = ?').get(Encrypter.hash(discordId)) as Pick<GithubUserMapping, 'github_username'> | undefined;

    return mapping?.github_username ?? null;
  }

  static getAllGithubUserMappings(): GithubUserMapping[] {
    const mappings = Database.db.prepare('SELECT * from github_user_mapping').all() as GithubUserMapping[];
    return mappings.map((mapping) => {
      return {
        ...mapping,
        discord_id: Encrypter.decrypt(mapping.discord_id)
      };
    });
  }

  static removeGithubUserMapping(discordId: string): number {
    const result = Database.db.prepare('DELETE FROM github_user_mapping WHERE discord_id_hash = ?').run(Encrypter.hash(discordId));
    return result.changes ?? 0;
  }

  //#endregion

  //# Knowledgebase

  static addToKnowledgebase(guildId: string, name: string, content: string) {
    if (content.length > 2000) return;

    Database.db.prepare('INSERT INTO knowledgebase(guild_id, name, content) VALUES (?, ?, ?)').run(guildId, name, content);
  }

  static removeFromKnowledgebase(id: number) {
    Database.db.prepare('DELETE from knowledgebase WHERE id = ?').run(id);
  }

  static editKnowledgebaseItem(id: number, content: string) {
    if (content.length > 2000) return;

    Database.db.prepare('UPDATE knowledgebase SET content = ? WHERE id = ?').run(content, id);
  }

  static getFromKnowledgebaseByName(guildId: string, name: string): KnowledgebaseItem | undefined {
    return Database.db.prepare('SELECT * from knowledgebase WHERE guild_id = ? AND name = ?').get(guildId, name) as KnowledgebaseItem | undefined;
  }

  static getFromKnowledgebase(id: number): KnowledgebaseItem | undefined {
    return Database.db.prepare('SELECT * from knowledgebase WHERE id = ?').get(id) as KnowledgebaseItem | undefined;
  }

  static getAllKnowledgebaseItems(guildId: string): KnowledgebaseItem[] {
    return Database.db.prepare('SELECT * from knowledgebase WHERE guild_id = ?').all(guildId) as KnowledgebaseItem[];
  }

  //#endregion

  //#region Private Help Tickets

  static createPrivateHelpTicket(userId: string, threadId: string) {
    Database.db.prepare('INSERT INTO private_help_tickets(user_id, user_id_hash, thread_id, status) VALUES (?, ?, ?, ?)').run(Encrypter.encrypt(userId), Encrypter.hash(userId), threadId, PrivateHelpTicketStatus.OPEN);
  }

  static closePrivateHelpTicket(threadId: string) {
    Database.db.prepare('UPDATE private_help_tickets SET status = ? WHERE thread_id = ?').run(PrivateHelpTicketStatus.CLOSED, threadId);
  }

  static getLatestPrivateHelpTicketBy(userId: string): PrivateHelpTicket | undefined {
    return Database.db.prepare('SELECT * from private_help_tickets WHERE user_id_hash = ? ORDER BY timestamp DESC LIMIT 1').get(Encrypter.hash(userId)) as PrivateHelpTicket | undefined;
  }

  static getAllOpenPrivateHelpTickets(): PrivateHelpTicket[] {
    const tickets = Database.db.prepare('SELECT * from private_help_tickets WHERE status = ?').all(PrivateHelpTicketStatus.OPEN) as PrivateHelpTicket[];
    return tickets.map((ticket) => {
      return {
        ...ticket,
        user_id: Encrypter.decrypt(ticket.user_id)
      };
    });
  }

  //#endregion

  //#region Role Buttons

  static putRoleButton(messageId: string, roleId: string) {
    Database.db.prepare('INSERT INTO role_buttons(message_id, role_id) VALUES (?, ?)').run(messageId, roleId);
  }

  static getRoleFromButton(messageId: string): string | null {
    const data = Database.db.prepare('SELECT role_id from role_buttons WHERE message_id = ?').get(messageId) as Pick<RoleButton, 'role_id'> | undefined;

    return data?.role_id ?? null;
  }

  //#endregion
}
