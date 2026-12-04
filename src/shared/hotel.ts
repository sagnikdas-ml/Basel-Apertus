export const HOTEL_NAME = 'Hotel Auri Basel';
export function hotelGreeting(language: string) {
  if (['de', 'gsw', 'rm'].includes(language)) return `Grüezi und willkommen im ${HOTEL_NAME}! Wie kann ich Ihnen helfen?`;
  if (language === 'fr') return `Bonjour et bienvenue à ${HOTEL_NAME} ! Comment puis-je vous aider ?`;
  if (language === 'it') return `Buongiorno e benvenuti all’${HOTEL_NAME}! Come posso aiutarvi?`;
  return `Hello! Welcome to ${HOTEL_NAME}! How can I help you today?`;
}
