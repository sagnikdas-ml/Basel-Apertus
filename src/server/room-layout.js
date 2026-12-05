export const ROOM_CLASSES = ['standard', 'deluxe', 'suite'];
export const HOTEL_ROOMS = Array.from({length:5},(_,floor)=>Array.from({length:5},(_,position)=>({
  roomNumber:String((floor+1)*100+position+1),floor:floor+1,
  roomType:['standard','standard','deluxe','deluxe','suite'][position],
  capacity:position===4?4:2,elevatorSide:position<2?'left':'right',
}))).flat();
export function requestedRoomClass(text='') {
  return text.toLowerCase().match(/\b(standard|deluxe|suite)\b/)?.[1] || '';
}
export function roomDirections(room) {
  return `Take the elevator to floor ${room.floor}, then turn ${room.elevatorSide}; room ${room.roomNumber} is on that side of the corridor.`;
}
// Public layout only: floor and side for a room number. Never reveals occupancy or guests.
export function roomDirectionAnswer(text = '') {
  if (!/\b(?:where|which floor|what floor|which way|directions?|how (?:do|can|to) (?:i )?(?:get|find|reach)|find)\b/i.test(text)) return '';
  if (/\b(?:book|reserve|check[ -]?in|check[ -]?out|key|card|lost|locked)\b/i.test(text)) return '';
  const number = text.match(/\b(?:room|zimmer|chambre|camera)\s+(\d{3})\b/i)?.[1];
  if (!number) return '';
  const room = HOTEL_ROOMS.find(candidate => candidate.roomNumber === number);
  return room ? roomDirections(room) : `Room ${number} is not one of our rooms. Our rooms are numbered 101 to 105, 201 to 205, 301 to 305, 401 to 405 and 501 to 505.`;
}
