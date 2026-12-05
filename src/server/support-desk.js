import { isProblem, inReceptionScope, scopeReply } from './topic-scope.js';
import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { bookingReference } from './booking-reference.js';
// Adapt the reference's polite-confirmation normalization, keeping explicit consent.
const confirmation = text => text.toLowerCase().replace(/[’']/g, "'").replace(/[.!?,]/g, ' ').replace(/\s+/g, ' ').trim().replace(/(?:\s+(?:please|thanks|thank you|very much))+$/g, '');
const yes = text => /^(yes|yes please|yes that.s correct|yes that.s right|yes that sounds good|fine|yes (?:i am|i'm) happy(?: with (?:that|it))?|correct|confirm|confirmed|that.s right|happy|i am happy(?: with (?:that|it))?|i'm happy(?: with (?:that|it))?|sure|go ahead|okay|ok|ja|oui|si|everything (?:is|was) (?:good|great|fine))$/.test(confirmation(text));
const no = text => /^(no|nope|no not really|no thank you|not happy|i am not happy|i'm not happy|not really|not satisfied|not correct|incorrect|cancel|nein|non)$/.test(confirmation(text));
const unhappy = text => no(text) || /^no\b/i.test(text.trim()) || /\b(?:unhappy|dissatisfied|disappointed|not (?:happy|satisfied)|(?:wasn.t|isn.t|not) (?:good|great|okay|ok))\b/i.test(text);
const sympathy = "I'm so sorry you're having trouble. I'd like to help.";
export function createSupportDesk(directory) {
 const path = directory ? join(directory, 'support-tickets.json') : null;
 if (directory) mkdirSync(directory,{recursive:true,mode:0o700});
 const tickets = path && existsSync(path) ? JSON.parse(readFileSync(path,'utf8')) : [];
 const save = () => { if(path){ writeFileSync(path+'.tmp',JSON.stringify(tickets,null,2),{mode:0o600}); renameSync(path+'.tmp',path); } };
 const allocate = () => { const used=new Set(tickets.map(t=>t.id)); if(used.size>=9999)throw new Error('Ticket capacity reached. Please try later.'); let id;do{id=randomInt(1,10000);}while(used.has(id));return id; };
 return {
  async advance(context,text,action,desk) {
   const response = reply => ({token:context.conversationToken||'',receiptToken:context.receiptToken||'',handled:true,privateHistory:true,reply});
   const end = () => { context.service=null;return {...response('Thank you. Goodbye!'),endConversation:true}; };
   if (context.service?.stage==='happy') {
    if(yes(text)||/^(thanks|thank you|bye|goodbye)[.!\s]*$/i.test(text.trim()))return end();
    if(unhappy(text) || isProblem(text)){context.service={stage:'offer-ticket',request:no(text)?'':text};return response(`${sympathy} Do you want to report a problem?`);}
    context.service=null; // A new substantive request starts another service.
   }
   if(context.service?.type==='cancel'){
    const flow=context.service;
    if(flow.stage==='reference'){const ref=bookingReference(text);if(!ref)return response('What is your booking reference?');flow.reference=ref;flow.stage='name';return response('What is the full name on the booking?');}
    if(flow.stage==='name'){flow.name=text.replace(/^my (?:full )?name is\s+/i,'').trim();flow.stage='document';return response('What is the passport or Swiss ID number on the booking?');}
    if(flow.stage==='document'){flow.document=text.replace(/\s/g,'').toUpperCase();flow.stage='confirm';return response('Please confirm: should I cancel this booking?');}
    if(flow.stage==='confirm'){
     if(no(text)){context.service=null;return response('Your booking is unchanged.');}
     if(!yes(text))return response('Should I cancel the booking? Please say yes or no.');
     const result=await desk.cancelReservation(flow.reference,flow.name,flow.document);
     if (!result) { context.service={stage:'offer-ticket',request:flow.request}; return response('Those details could not verify a cancellation. Do you want to report a problem?'); }
     context.service={stage:'happy'};
     return response(result ? 'Your booking is cancelled and the room is available. Are you happy with that?' : 'Those details did not verify a cancellable reservation. Would you like a support ticket?');
    }
   }
   if(context.service?.stage==='confirm-ticket'){
    const ticket=tickets.find(t=>t.id===context.service.id);
    if(yes(text)){ticket.status='open';ticket.confirmedAt=new Date().toISOString();save();context.service={stage:'happy'};return response(`Thank you for confirming. Ticket ${ticket.id} is recorded. Are you happy with that?`);}
    if(no(text)){ticket.status='cancelled';save();context.service={stage:'details'};return response('What should I record instead?');}
    ticket.request=text;save();return response(`Ticket ${ticket.id} records: ${text}. Is that correct?`);
   }
   if(action==='cancel_booking'){
    context.service={type:'cancel',stage:'reference',request:text};
    const ref=bookingReference(text);if(ref){context.service.reference=ref;context.service.stage='name';return response('What is the full name on the booking?');}
    return response('What is your booking reference?');
   }
   let request = text, consent = context.service?.stage === 'details';
   if (context.service?.stage === 'offer-ticket') {
     if (no(text)) { context.service=null; return response('No problem. I have not created a ticket. How else can I help?'); }
     if (!yes(text)) { if (action) context.service=null; else if (isProblem(text)) { context.service.request=text; return response(`${sympathy} Do you want to report this problem?`); } else { context.service=null; return inReceptionScope(text) ? null : response(scopeReply); } }
     else { request=context.service.request; consent=true; if (!request) { context.service={stage:'details'}; return response('Please describe the problem you want to report.'); } }
   }
   if(action || context.verifying || context.checkin)return null;
   if(/^(hi|hello|hey|thanks|thank you|goodbye|bye)[.!\s]*$/i.test(text.trim())) return /thanks|bye/i.test(text) ? end() : response(`Hello${context.claimedName?', '+context.claimedName:''}. How can I help?`);
   if (!consent) {
     if (isProblem(text)) { context.service={stage:'offer-ticket',request:/^(?:please )?(?:raise|create|open)(?: a)? support ticket[.!\s]*$/i.test(text.trim())?'':text}; return response(`${sympathy} Do you want to report a problem?`); }
     return inReceptionScope(text) ? null : response(scopeReply);
   }
   const ticket={id:allocate(),name:context.claimedName||'',request,status:'awaiting_confirmation',createdAt:new Date().toISOString()};
   tickets.push(ticket);save();context.service={stage:'confirm-ticket',id:ticket.id};
   return response(`Ticket ${ticket.id} records: ${request}. Is that correct?`);
  },
 };
}
