import { ApplicationIntegrationType, ChatInputCommandInteraction, Client, GuildMember, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { openModTicketModal, SetSeverity } from '../utils';

export default {
  name: 'mod-ticket',
  data: new SlashCommandBuilder()
    .setName('mod-ticket')
    .setDescription('Opens a mod private ticket and pulls the user into it.')
    .setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .addUserOption(option =>
      option
        .setName('user')
        .setDescription('The user to pull in to the ticket.')
        .setRequired(true)
    ),

  handler: async function (client: Client, interaction: ChatInputCommandInteraction) {
    try {
      const member = interaction.options.getMember('user') as GuildMember | null;
      if (!member) throw new Error('The specified user is not a server member.');

      await openModTicketModal(interaction, member);
    } catch (error: Error | any) {
      await interaction.reply({
        embeds: [{
          ...SetSeverity('error'),
          description: error.message
        }],

        flags: MessageFlags.Ephemeral,
      }).catch(() => {});
    }
  }
};