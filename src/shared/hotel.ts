export const HOTEL_NAME = 'Hotel Auri Basel';
export function hotelGreeting(language: string) {
  if (['de', 'gsw', 'rm'].includes(language)) return `Grüezi und willkommen im ${HOTEL_NAME}! Wie heißen Sie?`;
  if (language === 'fr') return `Bonjour et bienvenue à ${HOTEL_NAME} ! Comment vous appelez-vous ?`;
  if (language === 'it') return `Buongiorno e benvenuti all’${HOTEL_NAME}! Come si chiama?`;
  return `Hello! Welcome to ${HOTEL_NAME}! What is your name?`;
}
