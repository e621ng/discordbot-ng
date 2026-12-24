import { ActionRowBuilder, ButtonBuilder, ButtonComponent, ButtonInteraction, Client, ComponentType, MessageFlags, MessageMentions } from 'discord.js';
import { Button } from '../types';
import { createPrivateHelpTicketThread } from '../utils';

class OpenTicketForReportedMessageButton implements Button<Client> {
  id = 'open-ticket-for-reported-message';

  async execute(context: Client<boolean>, interaction: ButtonInteraction): Promise<void> {
    if (!interaction.inGuild()) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    try {
      const guild = await context.guilds.fetch(interaction.guildId);
      const message = await interaction.message.fetch();

      const buttons: ButtonComponent[] = [];
      const components: ButtonBuilder[] = [];
      for (const row of interaction.message.components) {
        if ('components' in row) {
          for (const component of row.components) {
            if (component.type === ComponentType.Button && component.customId != 'open-ticket-for-reported-message') {
              buttons.push(component);
            }
          }
        }
      }

      const freezeClaimButton = buttons.splice(buttons.findIndex(b => b.customId === 'claim-ticket' || b.customId === 'unclaim-ticket'))[0];
      if (freezeClaimButton) {
        components.push(ButtonBuilder.from(freezeClaimButton));
        components[0].setDisabled(true);
        if (buttons.length != 0) {
          buttons.forEach(b => components.push(ButtonBuilder.from(b)));
        }
        await message.edit({ components: [new ActionRowBuilder<ButtonBuilder>().addComponents(components)] });
      }

      const reportEmbed = message.embeds[0]!;
      const regex = new RegExp(MessageMentions.UsersPattern);

      const reportedMessageUrl = reportEmbed.fields[0].value;
      const reporterId = regex.exec(reportEmbed.fields[2].value)!.groups!.id;
      const additionalInfoIndex = reportEmbed.fields.findIndex(field => field.name === 'Additional Information');
      const additionalInfo = additionalInfoIndex === -1 ? '' : reportEmbed.fields[additionalInfoIndex].value;
      const reporter = await guild.members.fetch(reporterId) ?? await context.users.fetch(reporterId);

      const thread = await createPrivateHelpTicketThread(context, guild, null, `Ticket created by staff in response to message report: ${message.url}. Reported message: ${reportedMessageUrl}. ${additionalInfo ? `\n\nAdditional information provided in report:\n${additionalInfo.split('\n').map(c => `> ${c}`).join('\n')}` : ''}`, `Ticket: Message Report From ${reporter.displayName}`, [reporterId, interaction.user.id]);
      if (!thread) throw new Error('An error occured and a thread was not created.');

      const threadAlreadyCreated = message.embeds[0].fields.findIndex(f => f.name == 'Private Help Ticket');
      if (threadAlreadyCreated != -1) {
        thread.delete();
        throw new Error('A thread has already been created.');
      }

      await interaction.editReply({ content: `Ticket Created: ${thread}` });

      const requestIndex = reportEmbed.fields.findIndex(f => f.name == 'User Requested Private Ticket');
      if (requestIndex != -1) reportEmbed.fields.splice(requestIndex, 1);

      reportEmbed.fields.push({
        name: 'Private Help Ticket',
        value: thread.url,
        inline: false
      });

      if (freezeClaimButton) components[0].setDisabled(false);
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(components);
      await message.edit({ embeds: [reportEmbed], components: components.length ? [row] : [] });
    } catch (error: Error | any) {
      await interaction.editReply({ content: error.message }).catch(() => {});
    }
  }
}

export default new OpenTicketForReportedMessageButton();
