import { ActionRowBuilder, ButtonBuilder, ButtonInteraction, ButtonStyle, ChannelType, Client, ComponentType, EmbedBuilder, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { Button } from '../types';
import { SetSeverity } from '../utils';
import { Database } from '../shared/Database';

class ClaimTicketButton implements Button<Client> {
  id = 'claim-ticket';

  async execute(context: Client<boolean>, interaction: ButtonInteraction): Promise<void> {
    if (!interaction.inGuild()) return;

    try {
      const channel = await context.channels.fetch(interaction.channelId);

      const buttonIds: string[] = [];
      for (const row of interaction.message.components) {
        if ('components' in row) {
          for (const component of row.components) {
            if (component.type === ComponentType.Button && component.customId != null) {
              buttonIds.push(component.customId);
            }
          }
        }
      }

      if (!channel) throw new Error("The interaction channel couldn't be fetched.");
      if (!channel.isSendable()) throw new Error("I don't have permission to send messages in this channel.");

      if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageMessages)) throw new Error("You don't have permission to claim tickets.");

      if (buttonIds.includes('close-ticket')) {
        if (!channel.isThread() || channel.type != ChannelType.PrivateThread) throw new Error('This interaction was not run in a ticket thread.');

        await interaction.deferReply({ flags: [MessageFlags.Ephemeral] });

        const closeButton = new ButtonBuilder()
          .setCustomId('close-ticket')
          .setLabel('Click here if you no longer need help')
          .setStyle(ButtonStyle.Danger);

        const unclaimButton = new ButtonBuilder()
          .setCustomId('unclaim-ticket')
          .setLabel('Unclaim ticket')
          .setStyle(ButtonStyle.Primary);

        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(closeButton, unclaimButton);

        await interaction.message.edit({
          content: `${interaction.message.content}\n\nClaimed by: ${interaction.user}`,
          components: [row]
        });

        await channel.send({
          embeds: [{
            ...SetSeverity('success'),
            description: `This ticket has been claimed by ${interaction.user}.`
          }],
        });

        await interaction.editReply({ content: "You've claimed this ticket." });
      } else {
        const settings = await Database.getOrCreateSettings(interaction.guildId);
        if (interaction.channelId != settings.moderator_channel_id) throw new Error('This interaction was not run in the moderator channel.');

        const openTicketButton = buttonIds.includes('open-ticket-for-reported-message')
          ? new ButtonBuilder()
            .setCustomId('open-ticket-for-reported-message')
            .setLabel('Open Private Ticket')
            .setStyle(ButtonStyle.Primary)
          : null;

        const unclaimButton = new ButtonBuilder()
          .setCustomId('unclaim-ticket')
          .setLabel('Unclaim Report')
          .setStyle(ButtonStyle.Danger);

        const components = openTicketButton ? [openTicketButton, unclaimButton] : [unclaimButton];
        const row = new ActionRowBuilder<ButtonBuilder>().addComponents(components);

        const oldEmbed = interaction.message.embeds[0];

        const newEmbed = new EmbedBuilder()
          .setTitle('[Claimed] ' + oldEmbed.title)
          .setDescription(oldEmbed.description)
          .setColor(oldEmbed.color);

        const fields = oldEmbed.fields;
        const stopIndex = fields.findIndex(f => f.name === 'Reporter');

        const firstFields = fields.slice(0, stopIndex + 1);
        const lastFields = fields.slice(stopIndex + 1);

        for (const field of firstFields) {
          newEmbed.addFields(field);
        }

        newEmbed.addFields({ name: 'Claimed by', value: interaction.user.toString(), inline: false });

        for (const field of lastFields) {
          newEmbed.addFields(field);
        }

        await interaction.update({
          embeds: [newEmbed],
          components: [row]
        });
      }
    } catch (error: Error | any) {
      const method = interaction.deferred || interaction.replied ? 'followUp' : 'reply';
      await interaction[method]({ flags: [MessageFlags.Ephemeral], content: error.message }).catch(() => {});
    }
  }
}

export default new ClaimTicketButton();
