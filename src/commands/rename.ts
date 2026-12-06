import { ApplicationIntegrationType, ChatInputCommandInteraction, Client, InteractionContextType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { Database } from '../shared/Database';
import { deferInteraction, setChannelName, SetSeverity } from '../utils';

export default {
  name: 'rename',
  data: new SlashCommandBuilder()
    .setName('rename')
    .setDescription('Rename the general channel.')
    .setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addStringOption(option =>
      option
        .setName('new-name')
        .setDescription('The new name of the general channel.')
        .setRequired(true)
        .setMaxLength(100)
    ),

  handler: async function (client: Client, interaction: ChatInputCommandInteraction) {
    if (!interaction.inGuild()) return;
    await deferInteraction(interaction);

    try {
      const settings = await Database.getOrCreateSettings(interaction.guildId);
      if (!settings.general_chat_id) {
        await interaction.editReply({
          embeds: [{
            ...SetSeverity('warning'),
            description: 'No general channel has been configured.',
          }],
        });

        return;
      }

      const newName = interaction.options.getString('new-name', true);
      const channel = await setChannelName(client, interaction.guildId, settings.general_chat_id, newName);

      await interaction.editReply({
        embeds: [{
          ...SetSeverity('success'),
          description: `Done! I've updated the general channel name to: **${channel.name}**.`,
        }],
      });
    } catch (error: Error | any) {
      await interaction.editReply({
        embeds: [{
          ...SetSeverity('error'),
          description: error.message,
        }],
      });
    }
  }
};