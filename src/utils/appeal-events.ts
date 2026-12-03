import { ActionRowBuilder, APIEmbedField, ButtonBuilder, ButtonStyle, Client, DiscordAPIError, EmbedBuilder, Message } from 'discord.js';
import { config } from '../config';
import { Database } from '../shared/Database';
import { Appeal, AppealUpdate, E621Post } from '../types';
import { getE621Post, getE621PostDeletion, getE621PostFlag, PostAction, spoilerOrBlacklist } from './e621-utils';
import { getAuthor, getColor, getFields, parseMarkdownToField } from './event-utils';
import { humanizeCapitalization } from './string-utils';

export async function appealUpdateHandler(client: Client, update: string) {
  const data: AppealUpdate = JSON.parse(update);

  if (data.action == 'create') {
    postAppeal(client, data);
  } else {
    updateAppeal(client, data);
  }
}

async function postAppeal(client: Client, data: AppealUpdate) {
  const guildSettings = await Database.getOrCreateSettings(config.DISCORD_GUILD_ID!);

  if (!guildSettings || !guildSettings.appeals_channel_id) return;

  const channel = await client.channels.fetch(guildSettings.appeals_channel_id);

  if (!channel || !channel.isSendable()) return;

  const appeal = data.appeal;

  const { post, deletionReason } = await getAppealTarget(appeal);

  const embed = await createEmbedFromAppeal(appeal, deletionReason);

  const row = getButtons(post);

  const message = await channel.send({ embeds: [embed], components: row.components.length > 0 ? [row] : [] });

  await Database.putAppealOrUpdate(appeal.id, message.id);
}

async function updateAppeal(client: Client, data: AppealUpdate) {
  const guildSettings = await Database.getOrCreateSettings(config.DISCORD_GUILD_ID!);

  if (!guildSettings || !guildSettings.appeals_channel_id) return;

  const channel = await client.channels.fetch(guildSettings.appeals_channel_id);

  if (!channel || !channel.isSendable()) return;

  const messageId = await Database.getAppealMessageId(data.appeal.id);

  if (!messageId) return postAppeal(client, data);

  let message: Message | undefined;

  try {
    message = await channel.messages.fetch(messageId);
  } catch (e) {
    // Ignore unknown message errors
    if (!(e instanceof DiscordAPIError && e.code == 10008)) {
      throw e;
    }
  }

  if (!message || message.author.id != config.DISCORD_CLIENT_ID) return postAppeal(client, data);

  const { deletionReason } = await getAppealTarget(data.appeal);

  const embed = await createEmbedFromAppeal(data.appeal, deletionReason);
  await message.edit({ embeds: [embed] });
}

type AppealTarget = { post: E621Post | null, deletionReason: string | null };

async function getAppealTarget(appeal: Appeal): Promise<AppealTarget> {
  switch (appeal.category) {
    case 'flag': {
      const flag = await getE621PostFlag(appeal.target_id);
      const post = flag ? await getE621Post(flag.post_id) : null;
      return { post, deletionReason: flag?.reason ?? null };
    }
    case 'post_deletion': {
      // target_id is the PostDeletion record's ID, not the post's.
      const deletion = await getE621PostDeletion(appeal.target_id);
      const post = deletion ? await getE621Post(deletion.post_id) : null;
      return { post, deletionReason: deletion?.reason ?? null };
    }
    default:
      return { post: null, deletionReason: null };
  }
}

function getCategoryLabel(category: Appeal['category']): string {
  return humanizeCapitalization(category.replace(/_/g, ' '));
}

function getTitle(appeal: Appeal): string {
  if (!appeal.target) return `${getCategoryLabel(appeal.category)} appeal from ${appeal.user}`;

  switch (appeal.category) {
    case 'flag': return `Flag by: ${appeal.target}`;
    case 'post_deletion': return `Post Deletion by: ${appeal.target}`;
    default: return 'Unknown Appeal Category';
  }
}

async function getCustomFields(deletionReason: string | null): Promise<APIEmbedField[]> {
  if (!deletionReason) return [];

  return [{ name: 'Deletion Reason', value: await parseMarkdownToField(deletionReason), inline: true }];
}

async function createEmbedFromAppeal(appeal: Appeal, deletionReason: string | null): Promise<EmbedBuilder> {
  return new EmbedBuilder()
    .setTitle(getTitle(appeal))
    .setURL(`${config.E621_BASE_URL}/appeals/${appeal.id}`)
    .setAuthor(getAuthor(appeal))
    .setColor(getColor(appeal))
    .setFields(
      { name: 'Reason', value: await parseMarkdownToField(appeal.reason), inline: false },
      ...getFields({ ...appeal, category: getCategoryLabel(appeal.category) }),
      ...(await getCustomFields(deletionReason))
    )
    .setFooter({ text: `Appeal #${appeal.id}` });
}

function getButtons(post: E621Post | null): ActionRowBuilder<ButtonBuilder> {
  const row = new ActionRowBuilder<ButtonBuilder>();

  if (post && spoilerOrBlacklist(post).action != PostAction.Blacklist) {
    const button = new ButtonBuilder()
      .setLabel('Open Post')
      .setStyle(ButtonStyle.Link)
      .setURL(`${config.E621_BASE_URL}/posts/${post.id}`);

    row.addComponents(button);
  }

  return row;
}
