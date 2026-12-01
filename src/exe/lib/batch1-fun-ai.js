// BATCH 1 — Fun & AI (27 primary commands + aliases).
// Self-registers with newfeatures.js via registerBatch() at load time.
// Contract: HANDLERS[name] = async (ctx, query) => {} | alias string.
// ctx = { bot, msg, from, sender, senderName, isGroup, prefix }.
// Handlers NEVER throw: everything is wrapped in try/catch (wrap()).
import { registerBatch, readData, writeData, getMediaBuffer, fmtNum, makeStateStore } from './batch-helpers.js';
import { askAI, callGemini } from './ai.js';
import { Store } from './store.js';
import { getViralMeme } from './memes.js';

export const MENU_SECTION = `🤖 *10. AI Smart Tools*
• *imggen <prompt>* ➔ Generate an AI image
• *editphoto <prompt>* ➔ AI stylized photo (reply to a photo)
• *summarize <text>* ➔ Summarize long text
• *askdoc <question>* ➔ Ask about a replied message/doc
• *tr <lang> <text>* ➔ Translator (e.g. tr ur Hello)
• *grammar <text>* ➔ Fix grammar & spelling
• *letter <topic>* ➔ Write an application/letter
• *codehelp <code>* ➔ Explain or fix code
• *cv <details>* ➔ Build a CV
• *brandname <business>* ➔ Brand names + slogans
• *kahani <topic>* ➔ Kids bedtime story
• *horoscope <star>* ➔ Daily horoscope (just for fun)
• *khwab <dream>* ➔ Dream interpretation
• *personality* ➔ 5-question personality quiz

🎮 *11. Games*
• *tictactoe* ➔ Play XO vs bot
• *hangman* ➔ Guess the word
• *quiz* ➔ GK quiz + scoreboard
• *truthdare <truth|dare>* ➔ Truth or dare
• *8ball <question>* ➔ Magic 8-ball answer
• *rps <rock|paper|scissors>* ➔ Rock Paper Scissors
• *guessnum* ➔ Guess the number (1-100)
• *wordchain <word>* ➔ Word chain game
• *emojimovie* ➔ Guess movie from emojis
• *scramble* ➔ Unscramble the word
• *mathduel* ➔ Speed math challenge
• *gameboard* ➔ Top gamers
• *memecaption <caption>* ➔ Rate your meme caption`;

export const WEB_COMMANDS = [
  { cmd: '!imggen flying cat', desc: 'AI image generator' },
  { cmd: '!editphoto cyberpunk style', desc: 'AI photo editor (reply to photo)' },
  { cmd: '!summarize <long text>', desc: 'Summarize text' },
  { cmd: '!askdoc what is this about?', desc: 'Ask about replied message' },
  { cmd: '!tr ur Hello how are you', desc: 'Translator' },
  { cmd: '!grammar He go to school', desc: 'Grammar fixer' },
  { cmd: '!letter 3 days sick leave', desc: 'Application/letter writer' },
  { cmd: '!codehelp explain for loop', desc: 'Code explainer' },
  { cmd: '!cv Ali, driver, 3 years experience', desc: 'CV builder' },
  { cmd: '!brandname coffee shop', desc: 'Business names + slogans' },
  { cmd: '!kahani brave cat', desc: 'Kids bedtime story' },
  { cmd: '!horoscope aries', desc: 'Daily horoscope (fun)' },
  { cmd: '!khwab I saw an ocean', desc: 'Dream interpretation' },
  { cmd: '!personality', desc: 'Personality quiz' },
  { cmd: '!tictactoe', desc: 'Tic-tac-toe vs bot' },
  { cmd: '!hangman', desc: 'Hangman word game' },
  { cmd: '!quiz', desc: 'GK quiz + scoreboard' },
  { cmd: '!truthdare truth', desc: 'Truth or dare' },
  { cmd: '!8ball will I be rich?', desc: 'Magic 8-ball answer' },
  { cmd: '!rps rock', desc: 'Rock Paper Scissors' },
  { cmd: '!guessnum', desc: 'Guess the number (1-100)' },
  { cmd: '!wordchain apple', desc: 'Word chain game' },
  { cmd: '!emojimovie', desc: 'Guess movie from emojis' },
  { cmd: '!scramble', desc: 'Unscramble the word' },
  { cmd: '!mathduel', desc: 'Speed math challenge' },
  { cmd: '!gameboard', desc: 'Top gamers leaderboard' },
  { cmd: '!memecaption when WiFi drops at 1%', desc: 'Rate your meme caption' },
];

// ---------- shared helpers ----------
const gameStore = makeStateStore(10 * 60 * 1000);
const SCORE_FILE = 'batch1-games.json';

function wrap(fn) {
  return async (ctx, query) => {
    try {
      await fn(ctx, (query || '').trim());
    } catch (e) {
      console.error('[batch1] handler error:', e.message);
      try { await ctx.bot.sendMessage(ctx.from, '😅 Something went wrong, please try again!'); } catch {}
    }
  };
}

async function send(ctx, text) {
  try { await ctx.bot.sendMessage(ctx.from, text); } catch {}
}

async function react(ctx, emoji) {
  try {
    await ctx.bot.sock.sendMessage(ctx.from, { react: { text: emoji, key: ctx.msg.key } });
  } catch {}
}

function quotedText(ctx) {
  try {
    const qm = ctx.msg?.message?.extendedTextMessage?.contextInfo?.quotedMessage;
    if (!qm) return '';
    return qm.conversation || qm.extendedTextMessage?.text || '';
  } catch { return ''; }
}

// Cross-batch persona (data/batch-persona.json: chatId -> funny|teacher|formal|poet)
function personaPrefix(from) {
  try {
    const map = readData('batch-persona.json', null);
    const style = map && map[from];
    const lines = {
      funny: 'Reply in a witty, funny tone.',
      teacher: 'Explain clearly and thoroughly like a teacher.',
      formal: 'Reply in a formal and polite tone.',
      poet: 'Reply in a poetic tone.',
    };
    return (style && lines[style]) ? lines[style] + ' ' : '';
  } catch { return ''; }
}

async function askAIp(prompt, ctx) {
  return askAI(personaPrefix(ctx.from) + prompt, ctx.senderName || 'Friend');
}

function loadScores() {
  const s = readData(SCORE_FILE, { quiz: {}, mathduel: {}, guessnum: {} });
  s.quiz = s.quiz || {}; s.mathduel = s.mathduel || {}; s.guessnum = s.guessnum || {};
  return s;
}

const rnd = (n) => Math.floor(Math.random() * n);

// ---------- static data ----------
const HORO_TEMPLATES = [
  'Luck is on your side today! An old obstacle will clear up. Stay cautious with money. ⭐',
  'Great mood today — expect a fun catch-up with friends. Watch your sweet tooth and take care of your health. 😊',
  'Success at work or study! Your boss or teacher will be pleased. Good news may arrive by evening. 💼',
  'Patience pays off today — rushing could backfire. Seek blessings from your elders. 🤲',
  'Love is in the air! Someone special is thinking about you. 💕',
  'Travel looks favorable — a short trip will bring good results and new connections. 🧳',
  'Money matters look bright! Delayed funds may come through, just avoid impulse spending. 💰',
  'Your energy is bouncing back. Make time for a walk or workout today. 🏃',
  'Your words carry weight today — people will listen. Good day for an important decision. 🗣️',
  'Warm vibes at home! Spend quality time with family; an unexpected guest might drop by. 🏠',
  'A great day for studying or picking up a new skill. Your mind is sharp! 📚',
  'Spread a smile today — helping a stranger will bring real peace of mind. 😄',
];

const PQ = [
  'What do you enjoy most on a weekend?\n(a) Hanging out with friends (b) Watching movies/shows alone (c) Family time (d) Working or studying',
  'What is your first reaction in a tough situation?\n(a) Talk to a friend (b) Think it through alone (c) Find a solution right away (d) Pray about it',
  'How are you at a party?\n(a) Center of attention (b) Chilling in a corner (c) Mingling with everyone (d) I skip parties altogether',
  'What brings you the most happiness?\n(a) Helping people (b) Learning something new (c) Achieving a big goal (d) Enjoying peaceful quiet time',
  'If you suddenly won $100,000, what would you do?\n(a) Start a business (b) Travel the world (c) Spoil my family (d) Save and invest it',
];

const HW = ('pakistan cricket mango school mobile laptop chai biryani lahore karachi islamabad quetta peshawar ' +
  'multan faisalabad rawalpindi sialkot hyderabad sukkur gujranwala football hockey kabaddi tennis badminton ' +
  'squash boxing swimming racing wrestling book pen pencil paper teacher student exam class lesson homework ' +
  'doctor hospital medicine nurse patient health apple banana orange grapes watermelon peach cherry potato ' +
  'tomato onion carrot bread rice sugar').split(' ');

const SW = ('tiger garden river mountain desert ocean cloud storm thunder rainbow flower tree leaf forest jungle ' +
  'lion elephant monkey zebra camel horse donkey goat sheep cow buffalo chicken duck fish whale shark snake ' +
  'spider butterfly honey sugar salt pepper bread butter cheese milk egg rice wheat chair table window door ' +
  'roof wall light fan bulb mirror clock watch phone radio keyboard').split(' ');

const WC = [...new Set((
  'apple ant aeroplane alarm angel anchor arrow actor area april apron atlas award awake axis anger agree ahead ankle answer artist autumn avocado aisle ' +
  'ball bat boat book baby bird box bell beach boy bus bread brush button banana bench basket belt bicycle blanket board bottle brain brave break ' +
  'cat car cake cup cloud chair clock camel cow crown candy camera candle castle chain cheese chest chicken city coast color comic coral cotton ' +
  'dog door duck drum dance dear deep desk dawn deer dream doctor diamond doll donkey dusk diary dragon daisy ' +
  'elephant egg eagle engine earth east eleven end enjoy envelope elbow eager early echo elder ' +
  'fish fan frog food fox fire five flag flower forest friend fruit frame finger farmer frost ' +
  'goat girl game grape glass garden gate gift gold guitar guest globe grace grade grain green ' +
  'hat house horse hen honey happy heart hero hill hotel hunter harbor hammer habit hail ' +
  'ice igloo ink island iron insect ivory idea image index inner ivy input ' +
  'juice jug jet joker jam jungle jewel jacket jelly job jolly ' +
  'kite king key kitchen knife kitten kettle kind keeper koala kayak ' +
  'lion lemon lamp lake leaf light ladder lady land letter lucky lunch loyal logic ' +
  'mango monkey moon milk map magic melon metal mirror mother mountain mouse music market medal march marble master match ' +
  'nest nose night nail nine north nurse noble noise novel napkin needle ' +
  'orange owl ocean ox office oil onion opera olive orbit organ owner ' +
  'pen pencil parrot pizza plane park peacock peach pearl penny phone photo piano pilot pipe plant plate ' +
  'queen quilt quiz quest quiet quail ' +
  'rabbit rat rose road ring rain river rocket robot radio ready razor record relax ' +
  'sun star snake ship sand soap sugar salt sea shell smile stone storm sweet ' +
  'tiger tree table ten top train tent tower town toast track trade ' +
  'umbrella uncle unicorn uniform unit upset urban used under ' +
  'van violin vote vase value video visit voice vapor ' +
  'whale window water watch woman world wind wheat wheel white winter ' +
  'xerox xray xenon yak yarn yellow yoyo yogurt yummy zebra zoo zone zip zero zest'
).split(/\s+/))];

const QQ = [
  { q: 'What is the capital of Pakistan?', o: ['Lahore', 'Karachi', 'Islamabad', 'Peshawar'], a: 'c' },
  { q: 'Which is the largest ocean in the world?', o: ['Atlantic', 'Indian', 'Arctic', 'Pacific'], a: 'd' },
  { q: 'Which is the first Surah of the Quran?', o: ['Al-Baqarah', 'Al-Fatiha', 'Al-Ikhlas', 'Yasin'], a: 'b' },
  { q: 'What is the national language of Pakistan?', o: ['Punjabi', 'Urdu', 'English', 'Sindhi'], a: 'b' },
  { q: '2 + 2 × 2 = ?', o: ['8', '6', '4', '10'], a: 'b' },
  { q: 'Where is the Taj Mahal located?', o: ['Delhi', 'Agra', 'Jaipur', 'Lucknow'], a: 'b' },
  { q: 'Which is the longest river in the world?', o: ['Amazon', 'Nile', 'Ganges', 'Indus'], a: 'b' },
  { q: 'What is the national sport of Pakistan?', o: ['Cricket', 'Hockey', 'Football', 'Kabaddi'], a: 'b' },
  { q: 'Who was the first person to walk on the Moon?', o: ['Buzz Aldrin', 'Neil Armstrong', 'Yuri Gagarin', 'Michael Collins'], a: 'b' },
  { q: 'Who was the first Caliph of Islam?', o: ['Hazrat Umar', 'Hazrat Usman', 'Hazrat Ali', 'Hazrat Abu Bakr'], a: 'd' },
  { q: 'What is the height of K2?', o: ['8611m', '8848m', '8000m', '8125m'], a: 'a' },
  { q: 'Which part is called the "brain" of a computer?', o: ['RAM', 'CPU', 'Monitor', 'Keyboard'], a: 'b' },
  { q: 'Which is the fastest land animal?', o: ['Lion', 'Cheetah', 'Horse', 'Deer'], a: 'b' },
  { q: 'In which year did Pakistan gain independence?', o: ['1946', '1947', '1948', '1950'], a: 'b' },
  { q: 'How many days does Earth take to orbit the Sun?', o: ['360', '364', '365', '366'], a: 'c' },
  { q: 'Who is famously known by the title "Allama"?', o: ['Ghalib', 'Iqbal', 'Faiz', 'Mir'], a: 'b' },
  { q: 'What is the chemical formula of water?', o: ['CO2', 'H2O', 'O2', 'NaCl'], a: 'b' },
  { q: 'Which is the largest country in the world by area?', o: ['China', 'USA', 'Russia', 'Canada'], a: 'c' },
  { q: 'In which city is the Holy Kaaba located?', o: ['Madina', 'Jeddah', 'Makkah', 'Taif'], a: 'c' },
  { q: 'How many bones are in the adult human body?', o: ['196', '206', '216', '226'], a: 'b' },
  { q: 'What is the national flower of Pakistan?', o: ['Rose', 'Jasmine', 'Marigold', 'Lotus'], a: 'b' },
  { q: 'What is the height of Mount Everest?', o: ['8848m', '8611m', '8000m', '9000m'], a: 'a' },
  { q: 'How many legal balls are in a cricket over?', o: ['5', '6', '8', '10'], a: 'b' },
  { q: 'Who invented the telephone?', o: ['Edison', 'Graham Bell', 'Tesla', 'Newton'], a: 'b' },
  { q: 'Which is the largest mosque in Pakistan?', o: ['Badshahi', 'Faisal', 'Shah Jahan', 'Wazir Khan'], a: 'b' },
  { q: 'Which language has the most native speakers worldwide?', o: ['English', 'Hindi', 'Mandarin', 'Spanish'], a: 'c' },
  { q: 'In which Islamic month do Muslims fast?', o: ['Shawwal', 'Ramadan', 'Zil Hajj', 'Muharram'], a: 'b' },
  { q: '15 × 4 = ?', o: ['45', '50', '60', '70'], a: 'c' },
  { q: 'Where is the Statue of Liberty located?', o: ['London', 'Paris', 'New York', 'Rome'], a: 'c' },
  { q: 'Which is the famous fort in Lahore?', o: ['Rohtas', 'Shahi Qila', 'Bala Hisar', 'Attock'], a: 'b' },
  { q: 'How many chambers does the human heart have?', o: ['2', '3', '4', '5'], a: 'c' },
  { q: 'What was Quaid-e-Azam\'s full name?', o: ['Muhammad Ali Jinnah', 'Ali Jinnah', 'Muhammad Jinnah', 'Jinnah Khan'], a: 'a' },
  { q: 'What is the SI unit of electrical power?', o: ['Watt', 'Volt', 'Ampere', 'Ohm'], a: 'a' },
  { q: 'What is the national tree of Pakistan?', o: ['Neem', 'Deodar', 'Peepal', 'Sheesham'], a: 'b' },
  { q: 'How often are the Olympic Games held?', o: ['Every 2 years', 'Every 3 years', 'Every 4 years', 'Every 5 years'], a: 'c' },
  { q: 'What is the name of the Prophet\'s ﷺ mosque in Madina?', o: ['Masjid Quba', 'Masjid Nabawi', 'Masjid Haram', 'Masjid Aqsa'], a: 'b' },
  { q: 'Which planet is closest to Earth?', o: ['Mars', 'Venus', 'Mercury', 'Jupiter'], a: 'b' },
  { q: 'Who wrote the epic "Shahnameh"?', o: ['Rumi', 'Firdausi', 'Saadi', 'Hafiz'], a: 'b' },
  { q: '1000 grams equals how many kilograms?', o: ['1 kg', '10 kg', '100 kg', '0.1 kg'], a: 'a' },
  { q: 'Which is the largest city in Pakistan by population?', o: ['Lahore', 'Karachi', 'Faisalabad', 'Islamabad'], a: 'b' },
];

const TRUTHS = [
  'What is your biggest wish right now?', 'What is your funniest childhood memory?',
  'What are you most afraid of?', 'What was the funniest moment from your school days?',
  'Which food can you absolutely not stand?', 'If you were rich for one day, what would you do?',
  'Who was your favorite teacher and why?', 'Which habit do you wish you could quit?',
  'What did you buy with your very first paycheck?', 'Who do you love the most in life?',
  'Which song instantly puts you in a good mood?', 'If you could travel anywhere right now, where would you go?',
  'What is the biggest life lesson you have learned?', 'What is the very first thing you do after waking up?',
  'Which movie could you watch 10 times without getting bored?', 'Share one thing you genuinely like about yourself.',
  'What did you want to be when you grew up?', 'Which everyday task feels the hardest to you?',
  'Who gave you the best gift you have ever received?', 'If you could have one superpower, what would it be?',
  'Who is your closest friend?', 'What is your favorite season of the year?',
  'Which app on your phone do you use the most?', 'What is one dream you haven\'t fulfilled yet?',
  'What has been the proudest moment of your life so far?',
];

const DARES = [
  'Send the last photo in your gallery to the chat 📸', 'Do 10 push-ups right now 💪',
  'Send 2 lines from your favorite song 🎵', 'Talk using only emojis for the next 5 minutes 😎',
  'Send your funniest selfie 🤳', 'Write your name with your non-dominant hand and send a photo ✍️',
  'Stand on one leg for 30 seconds 🦵', 'Send a 2-line poem or quote you like 📝',
  'Send the bot a genuine compliment 😄', 'Google the meaning of your name and share it 🔍',
  'Type 5 words starting with "S" as fast as you can ⚡', 'Share one great thing about your city 🏙️',
  'Name 10 animals in one minute 🦁', 'Text a friend "miss you" right now 💌',
  'Drink a full glass of water without stopping 💧', 'Try to touch your nose with your tongue 😜',
  'Say "she sells seashells by the seashore" 3 times fast 🗣️', 'Find and share a childhood photo of yourself 👶',
  'Introduce yourself in the third person in your next message 🎤', 'Promise to start one good new habit today 🤝',
  'Write the recipe of your favorite dish in 2 lines 🍛', 'Eat a snack without using your hands 🍪',
  'Share your phone wallpaper 📱', 'Count backwards from 20 to 1 🔢',
  'Send a kind wish for everyone in the chat 🤲',
];

const BALL8 = [
  'Yes, definitely! ✅', 'Seems unlikely... 🤔', 'Yes, just be a little patient ⏳',
  'Not a chance! ❌', 'The stars say YES 🌟', 'Not the right time yet 🕐',
  'It\'s a 50-50 shot 🎲', 'Put in the effort and it\'ll happen 💪', 'Pray on it and see 🤲',
  'Yes, and very soon! 🎉', 'Maybe... ask again later 🔮', 'You already know the answer 😉',
  'No, not this time 🙅', 'Yes, just stay brave 🦁', 'Keep trying, good things are ahead 🤲',
  'You\'re thinking on the right track 👍', 'A bit risky — think carefully ⚠️', 'Yes! Good news is close 📯',
  'Focus on your work/studies for now 📚', 'Without a doubt, YES! 😄',
];

const EM = [
  { e: '🦁👑', m: 'the lion king', t: 'The Lion King' },
  { e: '🚢🧊💔', m: 'titanic', t: 'Titanic' },
  { e: '🕷️🧑', m: 'spiderman', t: 'Spiderman' },
  { e: '🦇🌃', m: 'batman', t: 'Batman' },
  { e: '🧙⚡', m: 'harry potter', t: 'Harry Potter' },
  { e: '🚗💨', m: 'fast and furious', t: 'Fast and Furious' },
  { e: '🦖🏝️', m: 'jurassic park', t: 'Jurassic Park' },
  { e: '❄️👸', m: 'frozen', t: 'Frozen' },
  { e: '🏴‍☠️🦜', m: 'pirates of the caribbean', t: 'Pirates of the Caribbean' },
  { e: '🐼🥋', m: 'kung fu panda', t: 'Kung Fu Panda' },
  { e: '💍🌋', m: 'lord of the rings', t: 'Lord of the Rings' },
  { e: '🚀🌌', m: 'interstellar', t: 'Interstellar' },
  { e: '🎈🏠', m: 'up', t: 'Up' },
  { e: '🐭🧀', m: 'ratatouille', t: 'Ratatouille' },
  { e: '🤖💙', m: 'robot', t: 'Robot' },
  { e: '🧜‍♀️🌊', m: 'the little mermaid', t: 'The Little Mermaid' },
  { e: '👻🚫', m: 'ghostbusters', t: 'Ghostbusters' },
  { e: '🦸🛡️', m: 'captain america', t: 'Captain America' },
  { e: '🐵🌍', m: 'planet of the apes', t: 'Planet of the Apes' },
  { e: '👽🚲', m: 'et', t: 'E.T.' },
];

// ---------- 1-14: AI & SMART TOOLS ----------
const imggen = wrap(async (ctx, q) => {
  if (!q) return send(ctx, '🎨 Example: *!imggen flying cat in space*');
  await react(ctx, '🎨');
  try { await ctx.bot.sendPresence(ctx.from, 'composing'); } catch {}
  await send(ctx, '🎨 Generating your image, please wait...');
  const seed = rnd(999999);
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(q)}?width=1024&height=1024&nologo=true&seed=${seed}`;
  try {
    await ctx.bot.sock.sendMessage(ctx.from,
      { image: { url }, caption: `🎨 *AwaisxBot AI Image*\nPrompt: ${q}` },
      { quoted: ctx.msg });
  } catch {
    await send(ctx, '😅 Could not generate image. Try a shorter prompt.');
  }
});

const editphoto = wrap(async (ctx, q) => {
  if (!q) return send(ctx, '🖼️ Reply to a photo with: *!editphoto cyberpunk style*');
  const media = await getMediaBuffer(ctx.msg, 'image');
  if (!media) return send(ctx, '❌ No photo found! Send or reply to a photo with *!editphoto <prompt>*.');
  await react(ctx, '🖼️');
  await send(ctx, '🖼️ Analyzing photo, please wait...');
  let desc = '';
  try {
    const { data } = await callGemini(':generateContent', {
      contents: [{ parts: [
        { inlineData: { mimeType: media.mimetype || 'image/jpeg', data: media.buffer.toString('base64') } },
        { text: 'Describe this image in one detailed English sentence.' },
      ] }],
    }, { timeoutMs: 15000 });
    desc = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
  } catch (e) { console.error('[batch1] editphoto vision:', e.message); }
  if (!desc) return send(ctx, '😅 Could not understand the photo, please try again.');
  const seed = rnd(999999);
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(desc + ', ' + q)}?width=1024&height=1024&nologo=true&seed=${seed}`;
  try {
    await ctx.bot.sock.sendMessage(ctx.from,
      { image: { url }, caption: `📝 Detected: ${desc}\n🎨 Style: ${q}` },
      { quoted: ctx.msg });
  } catch {
    await send(ctx, '😅 Could not generate the new image, please try again.');
  }
});

const summarize = wrap(async (ctx, q) => {
  const text = q || quotedText(ctx);
  if (!text) return send(ctx, '📝 Example: *!summarize <long text>*\nOr reply to any message with *!summarize*.');
  try { await ctx.bot.sendPresence(ctx.from, 'composing'); } catch {}
  const out = await askAIp('Give a concise summary of this text in clear English:\n\n' + text.slice(0, 4000), ctx);
  await send(ctx, '📝 *Summary:*\n' + out);
});

const askdoc = wrap(async (ctx, q) => {
  if (!q) return send(ctx, '📄 Reply to a text message or document with:\n*!askdoc what is this about?*');
  let text = quotedText(ctx);
  if (!text) {
    const media = await getMediaBuffer(ctx.msg, 'document');
    if (media && /text|plain/i.test(media.mimetype || '')) {
      try { text = media.buffer.toString('utf8'); } catch {}
    }
  }
  if (!text) return send(ctx, '❌ No text or document found in the replied message!');
  try { await ctx.bot.sendPresence(ctx.from, 'composing'); } catch {}
  const out = await askAIp(`Answer this question in clear English based on the text below: ${q}\n\nTEXT:\n${text.slice(0, 6000)}`, ctx);
  await send(ctx, '📄 ' + out);
});

const translate = wrap(async (ctx, q) => {
  if (!q) return send(ctx, '🌐 Example: *!tr ur Hello how are you*\n(en = English, ur = Urdu, ar = Arabic...)');
  // Parse formats: "hello to urdu" | "ur hello" | "en|ur hello" | plain text (default en->ur)
  let target = 'ur', source = 'en', text = q;
  const langNames = { english: 'en', urdu: 'ur', arabic: 'ar', hindi: 'hi', french: 'fr', german: 'de', spanish: 'es', turkish: 'tr', chinese: 'zh', punjabi: 'pa' };
  const toMatch = /^(.+?)\s+to\s+([a-z]+)\s*$/i.exec(q);
  if (toMatch) {
    text = toMatch[1].trim();
    const tName = toMatch[2].toLowerCase();
    target = langNames[tName] || (/^[a-z]{2}$/i.test(tName) ? tName.toLowerCase() : 'ur');
  } else {
    const parts = q.split(/\s+/);
    if (parts.length > 1 && /^[a-z]{2}(-[a-z]{2})?$/i.test(parts[0])) {
      target = parts[0].toLowerCase(); text = parts.slice(1).join(' ');
    }
  }
  // Auto-detect Urdu-script input (2026-10-15): MyMemory free API rejects
  // "auto" source, so detect from script. Urdu text defaults to en target.
  if (/[؀-ۿ]/.test(text)) {
    source = 'ur';
    if (target === 'ur') target = 'en';
  }
  if (!text) return send(ctx, '🌐 Please include text to translate: *!tr en Salam*');
  try {
    const res = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${source}|${target}`,
      { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error('api ' + res.status);
    const d = await res.json();
    const t = d?.responseData?.translatedText;
    if (!t || /MYMEMORY WARNING/i.test(t)) throw new Error('quota');
    await send(ctx, `🌐 *${target.toUpperCase()}:*\n${t}`);
  } catch (e) {
    console.error('[batch1] translate:', e.message);
    // Fallback (2026-10-15): MyMemory free quota is tiny and rate-limits fast.
    // Use the bot's AI as backup before giving up.
    try {
      const out = await askAIp(`Translate the following text to ${target}. Reply with ONLY the translation, nothing else:\n${text.slice(0, 900)}`, ctx);
      if (!out) throw new Error('empty');
      await send(ctx, `🌐 *${target.toUpperCase()}:*\n${out}`);
    } catch (e2) {
      console.error('[batch1] translate fallback:', e2.message);
      await send(ctx, '😅 Could not translate right now, please try again.');
    }
  }
});

const grammar = wrap(async (ctx, q) => {
  const text = q || quotedText(ctx);
  if (!text) return send(ctx, '✍️ Example: *!grammar He go to school yesterday*');
  try { await ctx.bot.sendPresence(ctx.from, 'composing'); } catch {}
  const out = await askAIp('Fix the grammar and spelling, keep the same language, reply only corrected text:\n' + text, ctx);
  await send(ctx, '✍️ *Corrected:*\n' + out);
});

const letter = wrap(async (ctx, q) => {
  if (!q) return send(ctx, '💌 Example: *!letter 3 days sick leave application*');
  try { await ctx.bot.sendPresence(ctx.from, 'composing'); } catch {}
  const out = await askAIp('Write a short, formal application/letter in clear English about: ' + q, ctx);
  await send(ctx, '💌 *Application:*\n' + out);
});

const codehelp = wrap(async (ctx, q) => {
  if (!q) return send(ctx, '💻 Example: *!codehelp explain how a for loop works*');
  try { await ctx.bot.sendPresence(ctx.from, 'composing'); } catch {}
  const out = await askAIp('Explain or fix this code simply in clear English:\n' + q, ctx);
  await send(ctx, '💻 ' + out);
});

const cv = wrap(async (ctx, q) => {
  if (!q) return send(ctx, '📋 Example: *!cv Ali, driver, 3 years experience, Lahore*');
  try { await ctx.bot.sendPresence(ctx.from, 'composing'); } catch {}
  const out = await askAIp('Create a neat, professional CV from this info in a clean WhatsApp-friendly English format: ' + q, ctx);
  await send(ctx, '📋 *CV:*\n' + out);
});

const brandname = wrap(async (ctx, q) => {
  if (!q) return send(ctx, '🏷️ Example: *!brandname specialty coffee shop*');
  try { await ctx.bot.sendPresence(ctx.from, 'composing'); } catch {}
  const out = await askAIp('Give 10 catchy business names and 5 taglines/slogans in English for: ' + q, ctx);
  await send(ctx, '🏷️ ' + out);
});

const kahani = wrap(async (ctx, q) => {
  if (!q) return send(ctx, '📖 Example: *!kahani the brave little cat*');
  try { await ctx.bot.sendPresence(ctx.from, 'composing'); } catch {}
  const out = await askAIp('Write a short, heartwarming bedtime story for kids in English with a good moral. Topic: ' + q, ctx);
  await send(ctx, '📖 *Story:*\n' + out);
});

const horoscope = wrap(async (ctx, q) => {
  const stars = ['aries', 'taurus', 'gemini', 'cancer', 'leo', 'virgo', 'libra', 'scorpio', 'sagittarius', 'capricorn', 'aquarius', 'pisces'];
  if (!q) return send(ctx, '⭐ Example: *!horoscope aries*\n(aries, taurus, gemini, cancer, leo, virgo, libra, scorpio, sagittarius, capricorn, aquarius, pisces)');
  const star = q.toLowerCase();
  if (!stars.includes(star)) return send(ctx, '⭐ Please enter a valid zodiac sign: aries, taurus, gemini... pisces');
  const today = new Date().toISOString().slice(0, 10);
  let seed = 0;
  for (const c of star + today) seed = (seed * 31 + c.charCodeAt(0)) >>> 0;
  const pick = HORO_TEMPLATES[seed % HORO_TEMPLATES.length];
  await send(ctx, `⭐ *${star.toUpperCase()} — Today's Horoscope:*\n${pick}\n\n(Just for fun 😄)`);
});

const khwab = wrap(async (ctx, q) => {
  if (!q) return send(ctx, '🌙 Example: *!khwab I saw a calm ocean*');
  try { await ctx.bot.sendPresence(ctx.from, 'composing'); } catch {}
  const out = await askAIp('Give a concise Islamic dream interpretation in clear English for:\n' + q, ctx);
  await send(ctx, '🌙 *Dream Interpretation:*\n' + out);
});

const personality = wrap(async (ctx, q) => {
  const key = (ctx.sender || ctx.from) + ':personality';
  let st = gameStore.get(key);
  if (!st) {
    st = { i: 0, answers: [] };
    gameStore.set(key, st);
    return send(ctx, '🧠 *Personality Quiz!* Answer 5 quick questions (a/b/c/d).\n\n*Question 1/5:*\n' + PQ[0] + '\n\nReply: *!personality a*');
  }
  if (!q) return send(ctx, `🧠 Reply with: *!personality a* (or b/c/d)\n\n*Question ${st.i + 1}/5:*\n` + PQ[st.i]);
  st.answers.push(q.slice(0, 60));
  st.i++;
  if (st.i < PQ.length) {
    gameStore.set(key, st);
    return send(ctx, `*Question ${st.i + 1}/5:*\n` + PQ[st.i] + '\n\nReply: *!personality a*');
  }
  gameStore.del(key);
  try { await ctx.bot.sendPresence(ctx.from, 'composing'); } catch {}
  const out = await askAIp('Based on these 5 answers, write a fun, upbeat personality analysis in concise English:\n' +
    st.answers.map((a, i) => `Q${i + 1} (${PQ[i].split('\n')[0]}): ${a}`).join('\n'), ctx);
  await send(ctx, '🧠 *Your Personality:*\n' + out);
});

// ---------- 15-27: GAMES ----------
function tttRender(b) {
  const e = b.map(c => c || '⬜');
  return `${e[0]}${e[1]}${e[2]}\n${e[3]}${e[4]}${e[5]}\n${e[6]}${e[7]}${e[8]}`;
}
function tttWin(b) {
  const L = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
  for (const [a, c, d] of L) if (b[a] && b[a] === b[c] && b[a] === b[d]) return b[a];
  return b.every(x => x) ? 'draw' : null;
}
const tictactoe = wrap(async (ctx, q) => {
  const key = (ctx.sender || ctx.from) + ':ttt';
  let st = gameStore.get(key);
  if (!st) {
    st = { b: Array(9).fill('') };
    if (!/^[1-9]$/.test(q)) {
      gameStore.set(key, st);
      return send(ctx, '❌⭕ *TicTacToe!* You ❌, Bot ⭕\n' + tttRender(st.b) + '\n\nPlay: *!ttt <1-9>* (cell number)');
    }
  }
  if (!/^[1-9]$/.test(q)) return send(ctx, 'Pick a number from 1 to 9: *!ttt 5*\n' + tttRender(st.b));
  const i = parseInt(q, 10) - 1;
  if (st.b[i]) return send(ctx, 'That spot is already taken! Pick another:\n' + tttRender(st.b));
  st.b[i] = '❌';
  let w = tttWin(st.b);
  if (w) {
    gameStore.del(key);
    return send(ctx, tttRender(st.b) + '\n' + (w === 'draw' ? '🤝 It\'s a draw!' : '🎉 You win! Congrats! 🥳'));
  }
  const empty = st.b.map((v, idx) => (v ? null : idx)).filter(v => v !== null);
  st.b[empty[rnd(empty.length)]] = '⭕';
  w = tttWin(st.b);
  if (w) {
    gameStore.del(key);
    return send(ctx, tttRender(st.b) + '\n' + (w === 'draw' ? '🤝 It\'s a draw!' : '🤖 Bot wins! Try again 😎'));
  }
  gameStore.set(key, st);
  return send(ctx, tttRender(st.b) + '\n\nYour turn: *!ttt <1-9>*');
});

function hmRender(st) {
  const prog = st.word.split('').map(c => (st.guessed.includes(c) ? c : '_')).join(' ');
  return `🔤 ${prog}\n❤️ Lives: ${'❤️'.repeat(Math.max(st.lives, 0)) || '—'}\n📝 Guessed: ${st.guessed.join(', ') || '-'}`;
}
const hangman = wrap(async (ctx, q) => {
  const key = (ctx.sender || ctx.from) + ':hangman';
  let st = gameStore.get(key);
  if (!st) {
    st = { word: HW[rnd(HW.length)], guessed: [], lives: 6 };
    gameStore.set(key, st);
    return send(ctx, '🎯 *Hangman!* Guess the word, 6 lives.\n' + hmRender(st) + '\n\nGuess: *!hangman <letter>*');
  }
  const letter = (q.toLowerCase().match(/[a-z]/) || [])[0];
  if (!letter) return send(ctx, 'Guess a single English letter: *!hangman a*\n' + hmRender(st));
  if (st.guessed.includes(letter)) return send(ctx, `'${letter}' was already guessed!\n` + hmRender(st));
  st.guessed.push(letter);
  if (!st.word.includes(letter)) st.lives--;
  if (st.word.split('').every(c => st.guessed.includes(c))) {
    gameStore.del(key);
    return send(ctx, `🎉 *You win!* The word was: *${st.word.toUpperCase()}* 🥳`);
  }
  if (st.lives <= 0) {
    gameStore.del(key);
    return send(ctx, `💀 *Game over!* The word was: *${st.word.toUpperCase()}*\nPlay again: *!hangman*`);
  }
  gameStore.set(key, st);
  return send(ctx, hmRender(st) + '\n\nGuess: *!hangman <letter>*');
});

const quizgame = wrap(async (ctx, q) => {
  const key = (ctx.sender || ctx.from) + ':quiz';
  let st = gameStore.get(key);
  if (!st) {
    const item = QQ[rnd(QQ.length)];
    st = { item };
    gameStore.set(key, st);
    return send(ctx, `❓ *Quiz:*\n${item.q}\nA) ${item.o[0]}\nB) ${item.o[1]}\nC) ${item.o[2]}\nD) ${item.o[3]}\n\nAnswer: *!quiz b*`);
  }
  const ans = (q.toLowerCase()[0] || '');
  if (!['a', 'b', 'c', 'd'].includes(ans)) return send(ctx, 'Reply with a, b, c, or d: *!quiz b*');
  gameStore.del(key);
  const correct = ans === st.item.a;
  const scores = loadScores();
  const id = ctx.sender;
  scores.quiz[id] = scores.quiz[id] || { name: ctx.senderName || 'Player', score: 0 };
  if (scores.quiz[id].name === 'Player' && ctx.senderName) scores.quiz[id].name = ctx.senderName;
  if (correct) scores.quiz[id].score++;
  writeData(SCORE_FILE, scores);
  return send(ctx, correct
    ? `✅ *Correct!* 🎉 (Your score: ${scores.quiz[id].score})`
    : `❌ Wrong! Correct answer: *${st.item.a.toUpperCase()}* (${st.item.o['abcd'.indexOf(st.item.a)]})`);
});

const truthdare = wrap(async (ctx, q) => {
  const c = q.toLowerCase();
  if (c !== 'truth' && c !== 'dare') {
    return send(ctx, '😏 Type: *!truthdare truth* or *!truthdare dare*');
  }
  const pick = c === 'truth' ? TRUTHS[rnd(TRUTHS.length)] : DARES[rnd(DARES.length)];
  return send(ctx, (c === 'truth' ? '🙊 *Truth:*\n' : '🔥 *Dare:*\n') + pick);
});

const eightball = wrap(async (ctx, q) => {
  if (!q) return send(ctx, '🔮 Example: *!8ball will I become rich?*');
  await send(ctx, `🔮 *${q}*\n\n${BALL8[rnd(BALL8.length)]}`);
});

const rps = wrap(async (ctx, q) => {
  const map = { rock: 'rock', r: 'rock', pathar: 'rock', paper: 'paper', p: 'paper', kagaz: 'paper', scissors: 'scissors', s: 'scissors', kaichi: 'scissors', kainchi: 'scissors' };
  const c = map[q.toLowerCase()];
  if (!c) return send(ctx, '✊✋✌️ Type: *!rps rock* / *paper* / *scissors*\n(or: r/p/s)');
  const bot = ['rock', 'paper', 'scissors'][rnd(3)];
  const EMO = { rock: '✊', paper: '✋', scissors: '✌️' };
  const NAME = { rock: 'Rock', paper: 'Paper', scissors: 'Scissors' };
  let res;
  if (c === bot) res = '🤝 Draw!';
  else if ((c === 'rock' && bot === 'scissors') || (c === 'paper' && bot === 'rock') || (c === 'scissors' && bot === 'paper')) res = '🎉 You win!';
  else res = '🤖 Bot wins!';
  await send(ctx, `You: ${EMO[c]} ${NAME[c]}  vs  Bot: ${EMO[bot]} ${NAME[bot]}\n${res}`);
});

const guessnum = wrap(async (ctx, q) => {
  const key = (ctx.sender || ctx.from) + ':guessnum';
  let st = gameStore.get(key);
  if (!st) {
    st = { n: 1 + rnd(100), tries: 0 };
    gameStore.set(key, st);
    return send(ctx, '🔢 *Guess the Number!* I picked a number from 1 to 100.\nGuess: *!guessnum 50*');
  }
  const g = parseInt(q, 10);
  if (!g || g < 1 || g > 100) return send(ctx, 'Enter a number from 1 to 100: *!guessnum 50*');
  st.tries++;
  if (g === st.n) {
    gameStore.del(key);
    const scores = loadScores();
    const id = ctx.sender;
    const prev = scores.guessnum[id]?.best ?? 999;
    scores.guessnum[id] = { name: ctx.senderName || 'Player', best: Math.min(prev, st.tries) };
    writeData(SCORE_FILE, scores);
    return send(ctx, `🎉 *Spot on!* The number was *${st.n}* — in ${st.tries} ${st.tries === 1 ? 'try' : 'tries'}! 🥳`);
  }
  gameStore.set(key, st);
  return send(ctx, g < st.n ? `📈 Go *higher*! (try ${st.tries})` : `📉 Go *lower*! (try ${st.tries})`);
});

const wordchain = wrap(async (ctx, q) => {
  const key = (ctx.sender || ctx.from) + ':wordchain';
  const w = q.toLowerCase().replace(/[^a-z]/g, '');
  let st = gameStore.get(key);
  const botReply = (usedList, fromLetter) => {
    const cand = WC.filter(x => x[0] === fromLetter && !usedList.includes(x));
    return cand.length ? cand[rnd(cand.length)] : null;
  };
  if (!st) {
    if (!w) return send(ctx, '🔗 Enter any English word to start: *!wordchain apple*');
    const bw = botReply([w], w[w.length - 1]);
    if (!bw) return send(ctx, `😅 No word found after '${w}' — you win! 🎉`);
    gameStore.set(key, { last: bw, used: [w, bw] });
    return send(ctx, `🔗 You: *${w}* → Bot: *${bw}*\nYour turn (starts with '${bw[bw.length - 1]}'): *!wordchain <word>*`);
  }
  if (!w) return send(ctx, `🔗 Enter a word starting with '${st.last[st.last.length - 1]}': *!wordchain <word>*`);
  if (w[0] !== st.last[st.last.length - 1]) return send(ctx, `❌ Word must start with *'${st.last[st.last.length - 1]}'*! Try again: *!wordchain <word>*`);
  if (st.used.includes(w)) return send(ctx, '❌ That word was already used! Try a new word.');
  st.used.push(w);
  const bw = botReply(st.used, w[w.length - 1]);
  if (!bw) {
    gameStore.del(key);
    return send(ctx, '🎉 *Nice!* Bot is out of words — you win! 🥳');
  }
  st.used.push(bw);
  st.last = bw;
  gameStore.set(key, st);
  return send(ctx, `🔗 You: *${w}* → Bot: *${bw}*\nYour turn ('${bw[bw.length - 1]}'): *!wordchain <word>*`);
});

const emojimovie = wrap(async (ctx, q) => {
  const key = (ctx.sender || ctx.from) + ':emojimovie';
  let st = gameStore.get(key);
  if (!st) {
    const item = EM[rnd(EM.length)];
    st = { item };
    gameStore.set(key, st);
    return send(ctx, `🎬 *Emoji Movie!* Guess the movie from these emojis:\n\n${item.e}\n\nGuess: *!emojimovie <movie title>*`);
  }
  const g = q.toLowerCase().replace(/[^a-z ]/g, '').trim();
  if (!g) return send(ctx, `🎬 ${st.item.e}\n\nGuess: *!emojimovie <movie>*`);
  const target = st.item.m;
  if (g === target || (g.length > 3 && (target.includes(g) || g.includes(target)))) {
    gameStore.del(key);
    return send(ctx, `🎉 *Correct!* The movie was: *${st.item.t}* 🥳`);
  }
  return send(ctx, '❌ Wrong! Try again. 🍿');
});

function scrambledWord(w) {
  const a = w.split('');
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  const s = a.join('');
  return s === w ? scrambledWord(w) : s;
}
const scramble = wrap(async (ctx, q) => {
  const key = (ctx.sender || ctx.from) + ':scramble';
  let st = gameStore.get(key);
  if (!st) {
    const word = SW[rnd(SW.length)];
    st = { word };
    gameStore.set(key, st);
    return send(ctx, `🔀 *Unscramble!* Rearrange these letters:\n\n*${scrambledWord(word).toUpperCase().split('').join(' ')}*\n\nAnswer: *!scramble <word>*`);
  }
  const g = q.toLowerCase().replace(/[^a-z]/g, '');
  if (!g) return send(ctx, 'Enter a word: *!scramble tiger*');
  if (g === st.word) {
    gameStore.del(key);
    return send(ctx, `🎉 *Correct!* The word was: *${st.word.toUpperCase()}* 🥳`);
  }
  return send(ctx, '❌ Wrong! Try again. 🔀');
});

const mathduel = wrap(async (ctx, q) => {
  const key = (ctx.sender || ctx.from) + ':mathduel';
  let st = gameStore.get(key);
  if (!st) {
    const ops = ['+', '-', '×'];
    const op = ops[rnd(ops.length)];
    const a = 2 + rnd(48), b = 2 + rnd(48);
    const ans = op === '+' ? a + b : op === '-' ? a - b : a * b;
    st = { ans, t: Date.now() };
    gameStore.set(key, st);
    return send(ctx, `⚡ *Math Duel!* Answer within 60 seconds:\n\n*${a} ${op} ${b} = ?*\n\nAnswer: *!mathduel <answer>*`);
  }
  if (Date.now() - st.t > 60000) {
    gameStore.del(key);
    return send(ctx, `⏰ *Time's up!* The answer was *${st.ans}*.\nPlay again: *!mathduel*`);
  }
  const g = parseInt(q, 10);
  if (isNaN(g)) return send(ctx, 'Enter a number: *!mathduel 42*');
  if (g === st.ans) {
    const secs = Math.round((Date.now() - st.t) / 1000);
    gameStore.del(key);
    const scores = loadScores();
    const id = ctx.sender;
    scores.mathduel[id] = scores.mathduel[id] || { name: ctx.senderName || 'Player', wins: 0, best: 999 };
    if (scores.mathduel[id].name === 'Player' && ctx.senderName) scores.mathduel[id].name = ctx.senderName;
    scores.mathduel[id].wins++;
    scores.mathduel[id].best = Math.min(scores.mathduel[id].best, secs);
    writeData(SCORE_FILE, scores);
    return send(ctx, `🎉 *Correct!* Solved in ${secs}s! ⚡ (Wins: ${scores.mathduel[id].wins})`);
  }
  return send(ctx, '❌ Wrong! Try again. ⚡');
});

const gameboard = wrap(async (ctx) => {
  const scores = loadScores();
  const agg = {};
  const add = (id, name, pts) => {
    if (!pts) return;
    agg[id] = agg[id] || { name: name || 'Player', pts: 0 };
    if (agg[id].name === 'Player' && name) agg[id].name = name;
    agg[id].pts += pts;
  };
  for (const [id, s] of Object.entries(scores.quiz)) add(id, s.name, (s.score || 0) * 10);
  for (const [id, s] of Object.entries(scores.mathduel)) add(id, s.name, (s.wins || 0) * 10);
  for (const [id, s] of Object.entries(scores.guessnum)) add(id, s.name, s.best < 999 ? Math.max(1, 20 - s.best) : 0);
  const top = Object.entries(agg).sort((a, b) => b[1].pts - a[1].pts).slice(0, 10);
  if (!top.length) return send(ctx, '🏆 No scores yet!\nPlay *!quiz*, *!mathduel*, or *!guessnum* to get on the board.');
  let out = '🏆 *Top Gamers:*\n';
  top.forEach(([id, s], i) => { out += `${i + 1}. ${s.name} — ${fmtNum(s.pts)} pts\n`; });
  await send(ctx, out);
});

const memecaption = wrap(async (ctx, q) => {
  if (!q) return send(ctx, '😂 Example: *!memecaption when the WiFi drops at 1% battery*');
  try { await ctx.bot.sendPresence(ctx.from, 'composing'); } catch {}
  try {
    const meme = await getViralMeme();
    if (meme?.url) {
      try {
        const mcap = '😂 *Meme of the moment!*\nNow rating your caption...';
        // GIFs need gifPlayback to animate on mobile (2026-10-15).
        const mpayload = /\.gif(\?|$)/i.test(meme.url || '')
          ? { video: { url: meme.url }, caption: mcap, gifPlayback: true }
          : { image: { url: meme.url }, caption: mcap };
        await ctx.bot.sock.sendMessage(ctx.from, mpayload,
          { quoted: ctx.msg });
      } catch {}
    }
  } catch (e) { console.error('[batch1] memecaption meme:', e.message); }
  const out = await askAIp(`Rate this meme caption from 1 to 10 for humor and add a short witty comment in English: "${q.slice(0, 200)}"`, ctx);
  await send(ctx, '😂 *Caption Score:*\n' + out);
});

// ---------- registry ----------
export const HANDLERS = {
  imggen, imagegen: 'imggen', aiphoto: 'imggen',
  editphoto, aiedit: 'editphoto',
  summarize, sum: 'summarize', khulasa: 'summarize',
  askdoc, pdfask: 'askdoc',
  translate, tr: 'translate', tarjuma: 'translate',
  grammar, fixgrammar: 'grammar',
  letter, darkhwast: 'letter', application: 'letter',
  codehelp, code: 'codehelp',
  cv, resume: 'cv',
  brandname, slogan: 'brandname',
  kahani,
  horoscope, sitara: 'horoscope',
  khwab, dream: 'khwab',
  personality, personalityquiz: 'personality', quizme: 'personality',
  tictactoe, ttt: 'tictactoe',
  hangman, phansi: 'hangman',
  quizgame, quiz: 'quizgame',
  truthdare, td: 'truthdare',
  '8ball': eightball, magic8: '8ball',
  rps, mora: 'rps',
  guessnum, guess: 'guessnum',
  wordchain, wordlink: 'wordchain',
  emojimovie, movieemoji: 'emojimovie',
  scramble, ultapulta: 'scramble',
  mathduel, mathfight: 'mathduel',
  gameboard, topgamers: 'gameboard',
  memecaption, captioncontest: 'memecaption',
};

registerBatch({ MENU_SECTION, WEB_COMMANDS, HANDLERS });
