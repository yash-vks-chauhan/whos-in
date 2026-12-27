import { expect, test } from 'vitest';
import { chatSchema, resolveIdentity } from '../src/chat.js';
import { detectConflicts } from '../src/roster.js';

// Everyday chats. The part after the bar is what the model read: "yes +1 q" is
// a yes with one guest for invitation q, and a title makes the message an
// invitation. "?" marks the messages that the organizer must be asked about.
// All other messages count without a question. The last lines say who is in.
const chats = `
# plain answers in a row need no question
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Me | yes
b Ben: Can't wait! I'm in | yes
c Cara: Sorry, can't make it | no
d Dev: 👍 | yes
e Eli: Yes! | yes
f Fay: yep | yes
g Gus: haan | yes
h Hana: Sure | yes
i Ian: Maybe | maybe
j Jo: yes | yes
= q: Ada Ben Dev Eli Fay Gus Hana Jo

# the same question again is not a second event
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Me | yes
n Host: Anyone else?
b Ben: Yes | yes
o Dev: Who else is coming?
c Cara: I'm in | yes
p Host: Reminder: dinner on Friday, who else is coming?
d Dev: Me | yes
= q: Ada Ben Cara Dev

# another question can be a second event that the model missed
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Me | yes
n Host: Who else wants to watch the match after?
b Ben: Me | yes ?
o Host: Anyone up for drinks on Saturday?
c Cara: Yes | yes ?
= q: Ada

# saying yes twice changes nothing
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Me | yes
b Ben: Is there parking?
c Host: Yes, behind the hall
d Cara: Great, taking the car then
e Dev: Same
f Ada: Yes | yes
= q: Ada

# an "ok" long after the invitation may be about anything
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Me | yes
b Ben: Is there parking?
c Host: Behind the hall
d Dev: The gate closes at nine
e Cara: ok | yes ?
= q: Ada

# a relative is a guest
q Host: BBQ on Sunday, who's coming? | "BBQ"
a Ada: I'm in | yes
b Ben: Not only me, my brother also | yes +1
c Ada: My sister is joining too | yes +1
= q: Ada+1 Ben+1

# parties and family
q Host: BBQ on Sunday, who's coming? | "BBQ"
a Ada: Me and my wife are coming | yes +1
b Ben: Me and Ria are in | yes +1
c Cara: Me, my wife and my son are coming | yes +2
d Dev: Kids are coming too, so 3 of us | yes +2
e Eli: Baby is coming with me | yes +1
f Fay: Papa is not coming, mummy and I are | yes +1
g Gus: Winter is coming but I'm in | yes
h Hana: Party of 2 coming | yes +1
i Ian: Wife is out of town so just me | yes
j Jo: My friend can't make it but I'm in | yes
k Kim: Can't come, my kid is sick | no
l Leo: Ada told me about it, I'm in | yes
= q: Ada+1 Ben+1 Cara+2 Dev+2 Eli+1 Fay+1 Gus Hana+1 Ian Jo Leo

# news about somebody else asks about that person
q Host: BBQ on Sunday, who's coming? | "BBQ"
a Ada: I'm in | yes
b Ben: Ada can't make it, she has fever ?
c Ben: Sarthak is coming too ?
= q: Ada

# the model turns plain words around
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Can't wait! I'm in | no ?
b Ben: Not coming | yes ?
c Cara: Sorry, can't make it | yes ?
d Dev: Yes, count me in | no ?
e Eli: I won't be able to come | yes ?
f Fay: Nahi aa paungi | yes ?
g Gus: Haan aaunga | no ?
h Hana: Haan pakka | no ?
i Ian: Mera mushkil hai yaar | yes ?
j Jo: Aaj nahi ho payega | yes ?
k Kim: Dekhte hain | yes ?
= q:

# the model passes over a later cancellation
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: I'm in | yes
b Ben: Me | yes
c Cara: Me | yes
d Dev: Count me in | yes
e Host: Great
f Ada: Sorry, can't come anymore ?
g Ben: Mera cancel kar do ?
h Cara: On my way, reaching in 10
i Dev: Can't find the place
= q: Ada Ben Cara Dev

# news and thanks are no answers
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Me | yes
b Ben: I'm in | yes
c Cara: Can't, sorry | no
d Host: Next time then
e Cara: Thanks! | yes ?
f Ada: I can't find the place | no ?
g Ben: No idea where it is either | no ?
= q: Ada Ben

# a question about others is no answer
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Me | yes
b Ben: Is Ada coming? | yes ?
c Cara: Who else is in? | yes ?
d Dev: Should we book a cab? | yes ?
e Eli: Can't on Friday, how about Saturday? | no
f Fay: Can I join? | yes
g Gus: Can we bring the kids? | yes +2
= q: Ada Fay Gus+2

# somebody who comes instead is not the writer
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: My brother will come instead of me | yes ?
b Ben: Me | yes
= q: Ben

# one answer for two events
q Host: Who needs a cab to the airport? | "Cab"
r Host: Dinner at Olive tonight, who's in? | "Dinner"
a Ada: In for both | yes q ?
b Ben: Cab and dinner please | yes r ?
c Cara: In for both | yes q, yes r
d Dev: Cab yes, dinner no | yes q, no r
e Eli: Both of us need the cab | yes +1 q
f Fay>q: No cab for me either | no q
g Gus: Me and both kids need the cab | yes +2 q
h Gus: Cancel all three of our cab seats | no q
i Eli: Neither of us needs the cab now, cancel both seats | no q
= q: Cara Dev
= r: Cara

# the writer's own answer counts next to news about somebody else
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Me | yes
b Ben: Need to cancel, sorry | no
c Cara: Flight cancelled, can't make it | no
d Dev: Pizza is coming? Then in | yes
e Eli: Me and my wife are coming | yes +1
f Fay: Weekend is coming, I'm in | yes
g Gus: Omar is sick and I have to do his shift, can't come | no
= q: Ada Dev Eli+1 Fay

# two people who can't make it are both out
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Me and Karl | yes +1
b Ben: Me and Lea | yes +1
c Ada: Me and Karl can't make it | no
d Ben: Lea can't make it, just me | yes
= q: Ben

# a trip with a programme is one event
q Host: Weekend trip to the lake! Hike on Saturday, picnic on Sunday. Who's in? | "Hike on Saturday and picnic on Sunday"
a Ada: Me | yes
b Ben: Count me in | yes
c Cara: Can't, sorry | no
= q: Ada Ben

# a yes to the question about a guest needs a number
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Me | yes
b Ben: In | yes
c Cara: Coming | yes
d Dev: Me too | yes
e Host: Ada, are you bringing Karl?
f Ada: Yes ?
g Host: Will you bring your kids?
o Ben: Yes ?
h Host: Cara, are you coming alone?
i Cara: No ?
k Host: Dev, can you bring your speaker?
l Dev: Yes
m Host: Dev, are you coming alone?
n Dev: Yes
r Cara: Can I sit with you Ada?
s Ada: Sure
t Cara: Are kids welcome?
u Dev: Yes
= q: Ada Ben Cara Dev

# thumbs up from people who are coming already
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Me | yes
b Ben: I'm in | yes
c Host: Booked for 8
d Ada: 👍
e Ben: Yes
f Ada: Me too
g Host: 👍
= q: Ada Ben

# a favour asked of one person is not about the event
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Me | yes
b Ben: I'm in | yes
c Ben: Ada can you bring your speaker?
d Ada: Can't, sorry
e Host: Ben, are you still at work?
f Ben: No, on my way
g Cara: Me too, with cake | yes
= q: Ada Ben Cara

# the model read that refusal as a no to the event
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Me | yes
b Ben: I'm in | yes
c Ben: Ada, can you bring your speaker?
d Ada: Can't, sorry | no ?
e Host: Ben can you get ice on the way?
f Ben: nahi yaar | no ?
= q: Ada Ben

# short answers after somebody else's answer or question
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Can't, sorry | no
b Ben: Yes | yes
c Cara: I'm in, what time? | yes
d Dev: Me | yes
e Eli: No | no
= q: Ben Cara Dev

# the last of two questions is meant
p Host: Landing on Sunday at 11, can anyone pick me up?
o Ada: I can
q Host: Also dinner on Monday since I'm in town, who's free? | "Dinner on Monday"
a Ada: Free | yes
b Ben: Me too! | yes
= q: Ada Ben

# a host who is coming too
q Host: We're going to the zoo on Sunday, who wants to join us? | "Zoo", yes
a Ada: Me | yes
= q: Ada Host

# ordinary words of the host call nothing off
q Host: Barbecue on Saturday at the lake, who's coming? | "Barbecue"
a Ada: Me | yes
b Ben: Can't, sorry | no
c Host: No worries Ben, let's do it next time
d Host: Cancel my alarm, it's Saturday 😄
e Host: Lunch next month is cancelled by the way
f Cara: I'm in | yes
= q: Ada Cara

# the host calls it off without a name for it
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Me | yes
b Ben: I'm in | yes
o Ben: What time?
c Host: Let's postpone guys, half of the team is sick ?
= q: Ada Ben

# a second evening is not a swap
q Host: Dinner on Friday, who is in? | "Dinner on Friday"
r Host: Dinner on Saturday, who is in? | "Dinner on Saturday"
a Ada: In for Friday | yes q
b Ada: Not only Friday, Saturday too | yes r
= q: Ada
= r: Ada

# words that a model can misread
q Host: Dinner on Friday, reply +1 if you're in | "Dinner"
a Ada: +1 | yes +1
b Ben: Friday mushkil hai yaar | yes ?
c Cara: +1 | yes
= q: Ada Cara

# somebody asks the host about another plan
q Host: Dinner on Friday at 8, who's in? | "Dinner"
a Ada: Me | yes
b Ben: Is the call at five still on?
c Host: No, we cancelled it
d Ada: Did you book the flight?
e Host: Not yet, let's postpone that
= q: Ada
`;

const words = { yes: 'confirmed', no: 'cancelled', maybe: 'tentative' } as const;
test.each(
  chats
    .trim()
    .split(/\n\n/u)
    .map((block) => {
      const [title, ...lines] = block.split('\n');
      return [title!.slice(2), lines] as const;
    }),
)('%s', (_, lines) => {
  const messages = [], activities = [], updates = [], asked: string[] = [], coming: Record<string, string[]> = {};
  for (const line of lines) {
    const people = line.match(/^= (\w+):(.*)$/u);
    if (people) {
      coming[people[1]!] = people[2]!.split(' ').filter(Boolean);
      continue;
    }
    const [, id, author, , replyTo, text, read = '', ask] = line.match(/^(\w+) (\w+)(>(\w+))?: (.*?)(?: \| (.*?))?( \?)?$/u)!;
    messages.push({ id, author, text, ...(replyTo ? { replyTo } : {}) });
    if (ask) asked.push(id!);
    for (const part of read.split(', ').filter(Boolean)) {
      const label = part.match(/^"(.*)"$/u)?.[1];
      if (label) {
        activities.push({ id: id!, label });
        continue;
      }
      const [, word, , guests = 0, activityId = 'q'] = part.match(/^(\w+)( \+(\d))?(?: (\w+))?$/u)!;
      updates.push({ id: id!, activityId, status: words[word as keyof typeof words], guests: Number(guests) });
    }
  }
  const chat = chatSchema.parse({ messages });
  const { activities: found, questions } = detectConflicts(chat, resolveIdentity(chat), { activities, updates });
  // Guests are counted at once, their names are a separate question.
  expect([...new Set(questions.filter((q) => q.reason !== 'guest_name').map((q) => q.messageId))]).toEqual(asked);
  expect(
    Object.fromEntries(
      found.map((a) => [
        a.id,
        a.people.filter((p) => p.status === 'confirmed').map((p) => p.name + (p.guests ? '+' + p.guests : '')).sort(),
      ]),
    ),
  ).toEqual(coming);
});
