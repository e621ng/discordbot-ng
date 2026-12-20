import { ApplicationIntegrationType, ChatInputCommandInteraction, Client, GuildMember, InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { deferInteraction, trySoftban } from '../utils';

export default {
  name: 'softban',
  data: new SlashCommandBuilder()
    .setName('softban')
    .setDescription('Bans and immediately unbans a user to purge messages.')
    .setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .addUserOption(option =>
      option
        .setName('user')
        .setDescription('The discord user to softban.')
        .setRequired(true))
    .addStringOption(option =>
      option
        .setName('reason')
        .setDescription('The reason for the softban')
        .setRequired(false)
        .setMaxLength(400))
    .addNumberOption(option =>
      option
        .setName('days')
        .setDescription('How far back to delete messages (in days, default: 7 days).')
        .setRequired(false)
        .setMinValue(0)
        .setMaxValue(7)),
  handler: async function (client: Client, interaction: ChatInputCommandInteraction) {
    await deferInteraction(interaction);

    if (!interaction.guild) return interaction.editReply('This command must be used in a server');

    if (!interaction.guild.members.me) return interaction.editReply('An error has occurred. Please try again later.');

    const user = interaction.options.getUser('user', true);
    const reason = interaction.options.getString('reason') ?? '';
    const seconds = (interaction.options.getNumber('days') ?? 7) * 86400;

    let banMember: GuildMember | null = null;

    try {
      banMember = await interaction.guild.members.fetch(user.id);
    } catch (e) {
      // Member not in server.
    }

    const member = await interaction.guild.members.fetch(interaction.user.id);

    if (banMember && member.roles.highest.comparePositionTo(banMember.roles.highest) <= 0) {
      return await interaction.editReply('You do not have permission to softban this user.');
    }

    if (banMember && !banMember.bannable) {
      return await interaction.editReply('I do not have permission to softban this user.');
    }

    try {
      await trySoftban(interaction.guild, user.id, (reason + ` Softban by ${interaction.user.username} (${interaction.user.id})`).trim(), seconds);
    } catch (e: Error | any) {
      console.error(e);
      return await interaction.editReply(e.message);
    }

    await interaction.editReply('Softban successful');
  }
};
