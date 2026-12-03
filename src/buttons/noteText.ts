import { AttachmentBuilder, ButtonInteraction, MessageFlags, Client } from 'discord.js';
import { Button } from '../types';
import { getSortedNotes } from '../utils';

class NoteTextButton implements Button<Client> {
  id = 'note-text';

  async execute(context: Client<boolean>, interaction: ButtonInteraction, userId: string): Promise<void> {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const notes = await getSortedNotes(userId);

    if (notes.length == 0) {
      await interaction.editReply({ content: 'No notes were found for this user.' });
      return;
    }

    const content = notes
      .map(n => `--- Note #${n.id} by ${n.mod_id} on ${new Date(n.timestamp).toISOString().replace(/\.\d{3}Z$/, 'Z')} ---\n${n.reason}`)
      .join('\n\n');

    await interaction.editReply({ files: [new AttachmentBuilder(Buffer.from(content), { name: `notes-${userId}.txt` })] });
  }
}

export default new NoteTextButton();
