import { notificationHandler } from '../lib/whatsapp.js';

export default notificationHandler({
  fields: ['ref', 'name', 'phone', 'pickupDate', 'pickupTime', 'items', 'total', 'notes'],
  templateEnv: 'WHATSAPP_ORDER_TEMPLATE',
  defaultTemplate: 'new_order_notification',
  includeMessageId: true,
});
