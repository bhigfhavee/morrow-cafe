import { notificationHandler } from '../lib/whatsapp.js';

export default notificationHandler({
  fields: ['ref', 'name', 'phone', 'guests', 'date', 'time', 'notes'],
  templateEnv: 'WHATSAPP_BOOKING_TEMPLATE',
  defaultTemplate: 'new_booking_notification',
});
