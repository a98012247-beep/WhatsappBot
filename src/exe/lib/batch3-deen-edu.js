// BATCH 3: Islamic Plus + Education (19 primary features, Roman Urdu UX)
// Helpers/state live here; public web mirror at public/extra-cmds/batch3.js
import { registerBatch, readData, writeData, fmtNum } from './batch-helpers.js';
import { askAI } from './ai.js';
import { getHadith, getPrayerTimes } from './islamic.js';

const DEEN = 'batch3-deen.json';
const EDU = 'batch3-edu.json';
const FETCH_TIMEOUT = 15000;

let botRef = null; // captured from ctx for the hadithday scheduler

async function send(ctx, text) {
  try {
    botRef = ctx.bot || botRef;
    const b = ctx.bot;
    const payload = { text: String(text) };
    if (b && typeof b.sendMessage === 'function') await b.sendMessage(ctx.from, payload);
    else if (b && b.sock && typeof b.sock.sendMessage === 'function') await b.sock.sendMessage(ctx.from, payload);
  } catch (e) { /* handlers never throw */ }
}

async function fetchJson(url) {
  // Robust fetch with retry (2026-10-14 fix for flaky APIs)
  const { fetchJsonRetry } = await import('./api-helper.js');
  return await fetchJsonRetry(url, { timeout: 15000, retries: 2 });
}
async function fetchText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.text();
}
function pkNow() {
  return new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Karachi' }));
}
function dayOfYearPK() {
  const n = pkNow();
  const s = new Date(n.getFullYear(), 0, 0);
  return Math.floor((n - s) / 86400000);
}
function readDeen() { return readData(DEEN, {}); }
function saveDeen(d) { writeData(DEEN, d); }
function readEdu() { return readData(EDU, {}); }
function saveEdu(d) { writeData(EDU, d); }

// In-memory pending Q&A (quiz games), scoped per chat
const pending = new Map(); // key -> { kind, ... }
function setPending(chat, obj) { pending.set(chat, obj); }
function getPending(chat) { return pending.get(chat) || null; }
function clearPending(chat) { pending.delete(chat); }

// ---------------- Built-in data ----------------

const SEERAH_QUIZ = [
  { q: 'Where was Prophet Muhammad ﷺ born?', o: ['Madinah', 'Makkah', 'Taif', 'Yathrib'], a: 1 },
  { q: 'In which CE year was the Prophet ﷺ born?', o: ['569', '571', '575', '580'], a: 1 },
  { q: "What was the name of the Prophet's ﷺ father?", o: ['Abdul Muttalib', 'Abdullah', 'Abu Talib', 'Hamza'], a: 1 },
  { q: "What was the name of the Prophet's ﷺ mother?", o: ['Khadija', 'Amina', 'Fatima', 'Haleema'], a: 1 },
  { q: 'Where was the first revelation received?', o: ['Cave of Hira', 'Cave of Thawr', 'Masjid al-Nabawi', 'Mina'], a: 0 },
  { q: 'What was the first word of the first revelation?', o: ['Qul', 'Iqra', 'Alhamd', 'Bismillah'], a: 1 },
  { q: 'Who was the first free adult man to accept Islam?', o: ['Ali (RA)', 'Abu Bakr (RA)', 'Umar (RA)', 'Uthman (RA)'], a: 1 },
  { q: 'Who was the first woman to accept Islam?', o: ['Aisha (RA)', 'Khadija (RA)', 'Fatima (RA)', 'Hafsa (RA)'], a: 1 },
  { q: 'In which Hijri year did the migration to Madinah take place?', o: ['1 AH', '2 AH', '3 AH', '5 AH'], a: 0 },
  { q: 'What was the old name of Madinah?', o: ['Tayma', 'Yathrib', 'Khaybar', 'Taif'], a: 1 },
  { q: 'When was the Battle of Badr fought?', o: ['1 AH', '2 AH', '3 AH', '4 AH'], a: 1 },
  { q: 'How many Muslims fought in the Battle of Badr?', o: ['1000', '313', '3000', '10000'], a: 1 },
  { q: 'When did the Battle of Uhud take place?', o: ['2 AH', '3 AH', '4 AH', '5 AH'], a: 1 },
  { q: 'When did the Battle of the Trench (Khandaq) take place?', o: ['3 AH', '4 AH', '5 AH', '6 AH'], a: 2 },
  { q: 'When was the Treaty of Hudaybiyyah signed?', o: ['5 AH', '6 AH', '7 AH', '8 AH'], a: 1 },
  { q: 'When did the Conquest of Makkah take place?', o: ['6 AH', '7 AH', '8 AH', '9 AH'], a: 2 },
  { q: 'When did the Prophet ﷺ perform the Farewell Pilgrimage?', o: ['8 AH', '9 AH', '10 AH', '11 AH'], a: 2 },
  { q: 'In which Hijri year did the Prophet ﷺ pass away?', o: ['9 AH', '10 AH', '11 AH', '12 AH'], a: 2 },
  { q: 'What was the blessed age of the Prophet ﷺ when he passed away?', o: ['60 years', '63 years', '65 years', '70 years'], a: 1 },
  { q: 'Who was the first Rightly Guided Caliph?', o: ['Umar (RA)', 'Abu Bakr (RA)', 'Uthman (RA)', 'Ali (RA)'], a: 1 },
  { q: 'Which is the first surah in the order of the Quran?', o: ['Al-Baqarah', 'Al-Fatiha', 'Al-Ikhlas', 'Ya-Sin'], a: 1 },
  { q: 'Which is the longest surah in the Quran?', o: ['Ali Imran', 'Al-Baqarah', 'An-Nisa', 'Al-Maida'], a: 1 },
  { q: "Which uncle of the Prophet ﷺ was martyred at Uhud?", o: ['Abbas (RA)', 'Hamza (RA)', 'Abu Talib', "Ja'far (RA)"], a: 1 },
  { q: "Where did the Night Journey (Isra wal-Mi'raj) begin?", o: ['Masjid al-Haram', 'Masjid al-Aqsa', 'Masjid al-Nabawi', 'Mina'], a: 0 },
  { q: 'Who led the Muslims during the migration to Abyssinia?', o: ["Uthman (RA)", "Ja'far al-Tayyar (RA)", 'Ali (RA)', 'Bilal (RA)'], a: 1 },
  { q: 'Which companion saw the dream of the Adhan?', o: ['Bilal (RA)', 'Abdullah ibn Zayd (RA)', 'Umar (RA)', 'Abu Bakr (RA)'], a: 1 },
  { q: 'Who was the first Muadhin (caller to prayer) in Islam?', o: ['Ammar (RA)', 'Bilal al-Habashi (RA)', 'Salman (RA)', 'Abu Huraira (RA)'], a: 1 },
  { q: 'Who was the youngest daughter of the Prophet ﷺ?', o: ['Zainab (RA)', 'Ruqayyah (RA)', 'Fatima (RA)', 'Umm Kulthum (RA)'], a: 2 },
  { q: 'What does "Khatam-un-Nabiyyin" mean?', o: ['Leader of Prophets', 'The Final Prophet', 'First Prophet', 'Teacher of Prophets'], a: 1 },
  { q: 'Which is the shortest surah in the Quran?', o: ['Al-Ikhlas', 'Al-Kawthar', 'Al-Asr', 'Al-Falaq'], a: 1 },
];

const SCIENCE_QUIZ = [
  { q: 'What is the chemical formula of water?', o: ['CO2', 'H2O', 'NaCl', 'O2'], a: 1 },
  { q: 'Which gas makes up the largest part of Earth’s atmosphere?', o: ['Oxygen', 'Nitrogen', 'Carbon Dioxide', 'Hydrogen'], a: 1 },
  { q: 'Which planet is closest to the Sun?', o: ['Venus', 'Mercury', 'Mars', 'Earth'], a: 1 },
  { q: 'What is the largest organ of the human body?', o: ['Liver', 'Heart', 'Skin', 'Brain'], a: 2 },
  { q: 'What is the approximate speed of light in a vacuum?', o: ['300,000 km/s', '150,000 km/s', '50,000 km/s', '1,000 km/s'], a: 0 },
  { q: 'How many bones are in an adult human body?', o: ['180', '206', '250', '300'], a: 1 },
  { q: 'What process powers the Sun?', o: ['Nuclear Fission', 'Nuclear Fusion', 'Combustion', 'Photosynthesis'], a: 1 },
  { q: 'Where does photosynthesis occur in a plant cell?', o: ['Mitochondria', 'Chloroplast', 'Nucleus', 'Ribosome'], a: 1 },
  { q: "What is Earth's natural satellite?", o: ['The Moon', 'Mars', 'Titan', 'Europa'], a: 0 },
  { q: 'Which scientist formulated the law of universal gravitation?', o: ['Albert Einstein', 'Isaac Newton', 'Galileo', 'Nikola Tesla'], a: 1 },
];

const HIFZ_AYAHS = [
  { ar: 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ', ur: 'In the name of Allah, the Entirely Merciful, the Especially Merciful.', ref: 'Al-Fatiha 1:1' },
  { ar: 'الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ', ur: 'All praise is due to Allah, Lord of the worlds.', ref: 'Al-Fatiha 1:2' },
  { ar: 'إِيَّاكَ نَعْبُدُ وَإِيَّاكَ نَسْتَعِينُ', ur: 'It is You we worship and You we ask for help.', ref: 'Al-Fatiha 1:5' },
  { ar: 'قُلْ هُوَ اللَّهُ أَحَدٌ', ur: 'Say: He is Allah, the One.', ref: 'Al-Ikhlas 112:1' },
  { ar: 'اللَّهُ الصَّمَدُ', ur: 'Allah, the Eternal Refuge.', ref: 'Al-Ikhlas 112:2' },
  { ar: 'لَمْ يَلِدْ وَلَمْ يُولَدْ', ur: 'He neither begets nor is born.', ref: 'Al-Ikhlas 112:3' },
  { ar: 'وَلَمْ يَكُن لَّهُ كُفُوًا أَحَدٌ', ur: 'And there is none comparable to Him.', ref: 'Al-Ikhlas 112:4' },
  { ar: 'إِنَّا أَعْطَيْنَاكَ الْكَوْثَرَ', ur: 'Indeed, We have granted you al-Kawthar.', ref: 'Al-Kawthar 108:1' },
  { ar: 'فَصَلِّ لِرَبِّكَ وَانْحَرْ', ur: 'So pray to your Lord and sacrifice.', ref: 'Al-Kawthar 108:2' },
  { ar: 'إِنَّ شَانِئَكَ هُوَ الْأَبْتَرُ', ur: 'Indeed, your enemy is the one cut off.', ref: 'Al-Kawthar 108:3' },
  { ar: 'وَالْعَصْرِ', ur: 'By time,', ref: 'Al-Asr 103:1' },
  { ar: 'إِنَّ الْإِنسَانَ لَفِي خُسْرٍ', ur: 'Indeed, mankind is in loss,', ref: 'Al-Asr 103:2' },
  { ar: 'إِلَّا الَّذِينَ آمَنُوا وَعَمِلُوا الصَّالِحَاتِ', ur: 'Except for those who have believed and done righteous deeds.', ref: 'Al-Asr 103:3' },
  { ar: 'قُلْ أَعُوذُ بِرَبِّ الْفَلَقِ', ur: 'Say: I seek refuge in the Lord of daybreak.', ref: 'Al-Falaq 113:1' },
  { ar: 'قُلْ أَعُوذُ بِرَبِّ النَّاسِ', ur: 'Say: I seek refuge in the Lord of mankind.', ref: 'An-Nas 114:1' },
  { ar: 'مَلِكِ النَّاسِ', ur: 'The Sovereign of mankind.', ref: 'An-Nas 114:2' },
  { ar: 'إِنَّ اللَّهَ مَعَ الصَّابِرِينَ', ur: 'Indeed, Allah is with the patient.', ref: 'Al-Baqarah 2:153' },
  { ar: 'فَاذْكُرُونِي أَذْكُرْكُمْ', ur: 'So remember Me; I will remember you.', ref: 'Al-Baqarah 2:152' },
  { ar: 'وَهُوَ مَعَكُمْ أَيْنَ مَا كُنتُمْ', ur: 'And He is with you wherever you are.', ref: 'Al-Hadid 57:4' },
  { ar: 'إِنَّ اللَّهَ يُحِبُّ الْمُحْسِنِينَ', ur: 'Indeed, Allah loves the doers of good.', ref: 'Al-Baqarah 2:195' },
  { ar: 'وَقُل رَّبِّ زِدْنِي عِلْمًا', ur: 'And say: My Lord, increase me in knowledge.', ref: 'Ta-Ha 20:114' },
  { ar: 'رَبَّنَا آتِنَا فِي الدُّنْيَا حَسَنَةً', ur: 'Our Lord, grant us good in this world.', ref: 'Al-Baqarah 2:201' },
  { ar: 'وَأَقِيمُوا الصَّلَاةَ', ur: 'And establish prayer.', ref: 'Al-Baqarah 2:43' },
  { ar: 'إِنَّ الصَّلَاةَ تَنْهَىٰ عَنِ الْفَحْشَاءِ وَالْمُنكَرِ', ur: 'Indeed, prayer prohibits immorality and wrongdoing.', ref: 'Al-Ankabut 29:45' },
  { ar: 'وَمَن يَتَّقِ اللَّهَ يَجْعَل لَّهُ مَخْرَجًا', ur: 'Whoever fears Allah, He will make a way out for them.', ref: 'At-Talaq 65:2' },
  { ar: 'فَإِنَّ مَعَ الْعُسْرِ يُسْرًا', ur: 'For indeed, with hardship comes ease.', ref: 'Ash-Sharh 94:5' },
  { ar: 'إِنَّ مَعَ الْعُسْرِ يُسْرًا', ur: 'Indeed, with hardship comes ease.', ref: 'Ash-Sharh 94:6' },
  { ar: 'وَلَسَوْفَ يُعْطِيكَ رَبُّكَ فَتَرْضَىٰ', ur: 'And your Lord will surely give you until you are pleased.', ref: 'Ad-Duha 93:5' },
  { ar: 'أَلَا بِذِكْرِ اللَّهِ تَطْمَئِنُّ الْقُلُوبُ', ur: 'Verily, in the remembrance of Allah do hearts find rest.', ref: 'Ar-Rad 13:28' },
  { ar: 'أَلَمْ تَرَ كَيْفَ فَعَلَ رَبُّكَ بِأَصْحَابِ الْفِيلِ', ur: 'Have you not seen how your Lord dealt with the companions of the elephant?', ref: 'Al-Fil 105:1' },
];

const WORDDAY = [
  { w: 'Serene', en: 'calm and peaceful', ur: 'pursukoon', ex: 'a serene lake at dawn' },
  { w: 'Brave', en: 'ready to face danger', ur: 'bahadur', ex: 'a brave soldier' },
  { w: 'Honest', en: 'truthful', ur: 'imaan-daar', ex: 'an honest answer' },
  { w: 'Generous', en: 'willing to give', ur: 'sakhi', ex: 'a generous host' },
  { w: 'Curious', en: 'eager to learn', ur: 'mutajassis', ex: 'a curious child' },
  { w: 'Patient', en: 'able to wait calmly', ur: 'sabr karne wala', ex: 'be patient' },
  { w: 'Ambitious', en: 'having strong goals', ur: 'buland himmat', ex: 'an ambitious plan' },
  { w: 'Humble', en: 'modest, not proud', ur: 'aajiz', ex: 'a humble request' },
  { w: 'Diligent', en: 'hardworking and careful', ur: 'mehnati', ex: 'a diligent student' },
  { w: 'Fragile', en: 'easily broken', ur: 'nazuk', ex: 'fragile glass' },
  { w: 'Vast', en: 'very large', ur: 'wasee', ex: 'the vast desert' },
  { w: 'Ancient', en: 'very old', ur: 'qadeem', ex: 'an ancient fort' },
  { w: 'Modern', en: 'of present times', ur: 'jadeed', ex: 'modern technology' },
  { w: 'Rapid', en: 'very fast', ur: 'tez raftar', ex: 'rapid growth' },
  { w: 'Silent', en: 'making no sound', ur: 'khamosh', ex: 'a silent night' },
  { w: 'Bright', en: 'full of light', ur: 'roshan', ex: 'a bright future' },
  { w: 'Gloomy', en: 'dark and sad', ur: 'udass', ex: 'a gloomy day' },
  { w: 'Wealthy', en: 'having much money', ur: 'daulatmand', ex: 'a wealthy family' },
  { w: 'Courage', en: 'bravery', ur: 'himmat', ex: 'show courage' },
  { w: 'Wisdom', en: 'deep knowledge', ur: 'hikmat', ex: 'words of wisdom' },
  { w: 'Gratitude', en: 'thankfulness', ur: 'shukr-guzari', ex: 'express gratitude' },
  { w: 'Effort', en: 'hard work', ur: 'koshish', ex: 'make an effort' },
  { w: 'Success', en: 'achieving a goal', ur: 'kamyabi', ex: 'taste success' },
  { w: 'Failure', en: 'not succeeding', ur: 'nakami', ex: 'learn from failure' },
  { w: 'Opportunity', en: 'a good chance', ur: 'mauqa', ex: 'grab the opportunity' },
  { w: 'Challenge', en: 'a difficult task', ur: 'challenge', ex: 'face the challenge' },
  { w: 'Victory', en: 'winning', ur: 'fatah', ex: 'a great victory' },
  { w: 'Defeat', en: 'losing', ur: 'shikast', ex: 'accept defeat' },
  { w: 'Journey', en: 'travelling', ur: 'safar', ex: 'a long journey' },
  { w: 'Destination', en: 'where you go', ur: 'manzil', ex: 'reach your destination' },
  { w: 'Memory', en: 'what you remember', ur: 'yaad', ex: 'sweet memories' },
  { w: 'Dream', en: 'a wish or sleep vision', ur: 'khwab', ex: 'follow your dream' },
  { w: 'Hope', en: 'expecting good', ur: 'umeed', ex: 'never lose hope' },
  { w: 'Fear', en: 'being afraid', ur: 'dar', ex: 'overcome fear' },
  { w: 'Joy', en: 'great happiness', ur: 'khushi', ex: 'tears of joy' },
  { w: 'Sorrow', en: 'deep sadness', ur: 'gham', ex: 'a time of sorrow' },
  { w: 'Anger', en: 'strong upset feeling', ur: 'ghussa', ex: 'control your anger' },
  { w: 'Peace', en: 'calm, no war', ur: 'aman', ex: 'world peace' },
  { w: 'Freedom', en: 'being free', ur: 'azadi', ex: 'fight for freedom' },
  { w: 'Justice', en: 'fairness', ur: 'insaaf', ex: 'demand justice' },
  { w: 'Mercy', en: 'kindness to others', ur: 'rehem', ex: 'show mercy' },
  { w: 'Trust', en: 'belief in someone', ur: 'aitbaar', ex: 'build trust' },
  { w: 'Betray', en: 'to cheat trust', ur: 'dagha dena', ex: 'never betray a friend' },
  { w: 'Forgive', en: 'to pardon', ur: 'maaf karna', ex: 'forgive mistakes' },
  { w: 'Apologize', en: 'to say sorry', ur: 'maazrat karna', ex: 'apologize sincerely' },
  { w: 'Promise', en: 'a commitment', ur: 'wada', ex: 'keep your promise' },
  { w: 'Secret', en: 'hidden thing', ur: 'raaz', ex: 'keep it a secret' },
  { w: 'Mystery', en: 'something unexplained', ur: 'israr', ex: 'solve the mystery' },
  { w: 'Miracle', en: 'amazing event', ur: "mo'jiza", ex: 'a miracle happened' },
  { w: 'Blessing', en: 'a gift from God', ur: 'neemat', ex: 'count your blessings' },
  { w: 'Curse', en: 'a bad wish', ur: 'laanat', ex: 'a terrible curse' },
  { w: 'Wealth', en: 'riches', ur: 'daulat', ex: 'health is wealth' },
  { w: 'Poverty', en: 'being poor', ur: 'ghurbat', ex: 'fight poverty' },
  { w: 'Hunger', en: 'need for food', ur: 'bhook', ex: 'die of hunger' },
  { w: 'Thirst', en: 'need for water', ur: 'pyaas', ex: 'quench your thirst' },
  { w: 'Harvest', en: 'gathering crops', ur: 'fasal katna', ex: 'a rich harvest' },
  { w: 'Drought', en: 'no rain period', ur: 'qahat', ex: 'a severe drought' },
  { w: 'Flood', en: 'too much water', ur: 'sailaab', ex: 'the flood destroyed homes' },
  { w: 'Storm', en: 'violent weather', ur: 'toofan', ex: 'a heavy storm' },
  { w: 'Earthquake', en: 'shaking of earth', ur: 'zalzala', ex: 'a strong earthquake' },
  { w: 'Volcano', en: 'erupting mountain', ur: 'aatish-fishan', ex: 'an active volcano' },
  { w: 'Island', en: 'land in water', ur: 'jazeera', ex: 'a small island' },
  { w: 'Ocean', en: 'huge sea', ur: 'samandar', ex: 'the deep ocean' },
  { w: 'River', en: 'flowing water', ur: 'darya', ex: 'a wide river' },
  { w: 'Mountain', en: 'high land', ur: 'pahar', ex: 'climb the mountain' },
  { w: 'Valley', en: 'low land between hills', ur: 'waadi', ex: 'a green valley' },
  { w: 'Forest', en: 'many trees', ur: 'jangal', ex: 'a dense forest' },
  { w: 'Desert', en: 'dry sandy land', ur: 'sehra', ex: 'cross the desert' },
  { w: 'Garden', en: 'plants area', ur: 'bagh', ex: 'a lovely garden' },
  { w: 'Flower', en: 'bloom', ur: 'phool', ex: 'a red flower' },
  { w: 'Tree', en: 'big plant', ur: 'darakht', ex: 'plant a tree' },
  { w: 'Bird', en: 'flying animal', ur: 'parinda', ex: 'a singing bird' },
  { w: 'Fish', en: 'water animal', ur: 'machhli', ex: 'catch a fish' },
  { w: 'Insect', en: 'small bug', ur: 'keera', ex: 'a tiny insect' },
  { w: 'Animal', en: 'living creature', ur: 'janwar', ex: 'a wild animal' },
  { w: 'Human', en: 'a person', ur: 'insan', ex: 'every human' },
  { w: 'Child', en: 'young person', ur: 'bachcha', ex: 'a happy child' },
  { w: 'Elder', en: 'old person', ur: 'buzurg', ex: 'respect elders' },
  { w: 'Friend', en: 'close companion', ur: 'dost', ex: 'a true friend' },
  { w: 'Enemy', en: 'opponent', ur: 'dushman', ex: 'defeat the enemy' },
  { w: 'Neighbor', en: 'nearby liver', ur: 'parosi', ex: 'a kind neighbor' },
  { w: 'Stranger', en: 'unknown person', ur: 'ajnabi', ex: 'a total stranger' },
  { w: 'Guest', en: 'visitor', ur: 'mehmaan', ex: 'welcome the guest' },
  { w: 'Host', en: 'one who receives', ur: 'mezban', ex: 'a generous host' },
  { w: 'Leader', en: 'one who leads', ur: 'rehnuma', ex: 'a strong leader' },
  { w: 'Follower', en: 'one who follows', ur: 'pairukaar', ex: 'loyal followers' },
  { w: 'Teacher', en: 'one who teaches', ur: 'ustad', ex: 'a kind teacher' },
  { w: 'Student', en: 'learner', ur: 'talib-e-ilm', ex: 'a bright student' },
  { w: 'Doctor', en: 'healer', ur: 'doctor', ex: 'visit the doctor' },
  { w: 'Engineer', en: 'builder/designer', ur: 'engineer', ex: 'a civil engineer' },
  { w: 'Farmer', en: 'crop grower', ur: 'kisaan', ex: 'a hardworking farmer' },
  { w: 'Merchant', en: 'trader', ur: 'tajir', ex: 'a rich merchant' },
  { w: 'Soldier', en: 'army man', ur: 'sipahi', ex: 'a brave soldier' },
  { w: 'King', en: 'ruler', ur: 'badshah', ex: 'the wise king' },
  { w: 'Queen', en: 'female ruler', ur: 'malka', ex: 'the kind queen' },
  { w: 'Servant', en: 'helper', ur: 'naukar', ex: 'a loyal servant' },
  { w: 'Master', en: 'owner/boss', ur: 'maalik', ex: 'serve your master' },
  { w: 'Gift', en: 'present', ur: 'tohfa', ex: 'a birthday gift' },
  { w: 'Prize', en: 'award', ur: 'inaam', ex: 'win a prize' },
  { w: 'Reward', en: 'return for work', ur: 'sila', ex: 'a great reward' },
  { w: 'Punishment', en: 'penalty', ur: 'saza', ex: 'a fair punishment' },
];

const SPELL_WORDS = [
  { w: 'beautiful', h: 'lovely or pleasing (tricky vowels!)' },
  { w: 'necessary', h: 'essential / required (one c, double s)' },
  { w: 'occurrence', h: 'an event or incident (double c, double r)' },
  { w: 'accommodate', h: 'to provide space for (double c, double m)' },
  { w: 'rhythm', h: 'musical beat / flow (no standard vowels!)' },
  { w: 'entrepreneur', h: 'business founder (French origin)' },
  { w: 'colleague', h: 'coworker / teammate' },
  { w: 'definitely', h: 'certainly / without doubt (i, not a!)' },
  { w: 'separate', h: 'split apart (par, not per!)' },
  { w: 'receive', h: 'to get something (e before i after c)' },
  { w: 'believe', h: 'to accept as true (i before e)' },
  { w: 'weird', h: 'strange / unusual (e before i!)' },
  { w: 'conscience', h: 'inner sense of right and wrong' },
  { w: 'embarrass', h: 'make someone feel awkward (double r, double s)' },
  { w: 'maintenance', h: 'upkeep / regular repair' },
  { w: 'questionnaire', h: 'a written list of survey questions' },
  { w: 'vacuum', h: 'empty space / suction cleaner (double u!)' },
  { w: 'privilege', h: 'special right or advantage' },
  { w: 'calendar', h: 'chart of days and months (ends in -ar)' },
  { w: 'successful', h: 'achieving a goal (double c, double s)' },
  { w: 'tomorrow', h: 'the day after today (one m, double r)' },
  { w: 'occasion', h: 'special event (double c, single s)' },
  { w: 'recommend', h: 'suggest as good (one c, double m)' },
  { w: 'beginning', h: 'the start of something (double n)' },
  { w: 'occurred', h: 'happened in the past (double c, double r)' },
  { w: 'writing', h: 'putting words on paper (drop the e!)' },
  { w: 'grammar', h: 'rules of a language (double m, ends in -ar)' },
  { w: 'knowledge', h: 'understanding / learning (silent k!)' },
  { w: 'honest', h: 'truthful and sincere (silent h!)' },
  { w: 'hour', h: '60 minutes (silent h!)' },
  { w: 'psychology', h: 'study of the mind (silent p!)' },
  { w: 'knife', h: 'cutting blade (silent k!)' },
  { w: 'island', h: 'land surrounded by water (silent s!)' },
  { w: 'debt', h: 'money owed (silent b!)' },
  { w: 'subtle', h: 'delicate / understated (silent b!)' },
  { w: 'foreign', h: 'from another country (silent g!)' },
  { w: 'weight', h: 'how heavy something is (e before i!)' },
  { w: 'height', h: 'how tall something is (e before i!)' },
  { w: 'leisure', h: 'free time / relaxation' },
  { w: 'seize', h: 'grab or take hold of suddenly' },
  { w: 'their', h: 'belonging to them (e before i!)' },
  { w: 'there', h: 'in that place' },
  { w: "they're", h: 'contraction of they are (apostrophe!)' },
  { w: 'your', h: 'belonging to you' },
  { w: "you're", h: 'contraction of you are (apostrophe!)' },
  { w: 'its', h: 'belonging to it (no apostrophe!)' },
  { w: "it's", h: 'contraction of it is (apostrophe!)' },
  { w: 'than', h: 'used for comparisons' },
  { w: 'then', h: 'refers to time / next' },
  { w: 'lose', h: 'opposite of win (single o!)' },
];

const SCIENCE_FACTS = [
  'The human brain contains roughly 86 billion neurons.',
  'Light travels at 299,792 km/s — the fastest thing in the universe.',
  'Water’s chemical formula is H2O: two hydrogen atoms and one oxygen atom.',
  'About 60% of the adult human body is made of water.',
  'The human heart beats around 100,000 times every day.',
  'Bone is about five times stronger than steel, pound for pound.',
  'The Moon is drifting about 3.8 cm farther away from Earth every year.',
  'The Sun is 109 times wider than Earth in diameter.',
  'A bolt of lightning is about five times hotter than the surface of the Sun.',
  'Natural honey never spoils — 3,000-year-old edible honey has been found in tombs.',
  'An octopus has 3 hearts and 9 brains.',
  'Jellyfish have no brain at all.',
  'Ants can lift up to 50 times their own body weight.',
  'Honeybees flap their wings about 200 times per second.',
  'The human nose can distinguish over 1 trillion different scents.',
  'Every person has a unique tongue print, just like fingerprints.',
  'If uncoiled, the DNA in a single human cell stretches about 2 meters.',
  'Earth is approximately 4.5 billion years old.',
  'Mount Everest grows about 4 mm taller each year due to tectonic uplift.',
  'The deepest point in the ocean is the Mariana Trench, around 11 km deep.',
  'Neem is called the "village pharmacy" for its wide traditional medicinal uses.',
  'Vitamin C deficiency causes scurvy.',
  'Earth’s air is about 78% nitrogen and 21% oxygen.',
  'The ozone layer blocks harmful ultraviolet (UV) rays from the Sun.',
  'Pure water boils at 100°C at standard sea-level pressure.',
  'Ice floats on water because it is less dense than liquid water.',
  'The human eye can distinguish roughly 10 million colors.',
  'The smallest bone in the body is the stapes in the ear, only about 3 mm long.',
  'Babies are born with about 300 bones, which fuse into 206 in adulthood.',
  'Fingernails are made of keratin, a tough structural protein.',
  'Human hair grows about 1.25 cm per month on average.',
  'Parts of the brain are more active during REM sleep than when awake.',
  'Humans spend roughly one-third of their lives sleeping.',
  'Caffeine keeps you alert by blocking adenosine receptors in the brain.',
  'Tea is the second most consumed drink in the world after water.',
  'Rice is a staple food for more than half of the world’s population.',
  'Potatoes grow underground and are classified as stem tubers.',
  'Botanically, a tomato is a fruit, not a vegetable.',
  'Scientifically, a banana is classified as a berry.',
  'Strawberries are the only fruit with seeds on the outside.',
  'Apples float in water because roughly 25% of their volume is air.',
  'Carrots were originally purple before orange varieties were bred in the Netherlands.',
  'Chopping onions releases sulfur compounds that irritate the eyes and cause tears.',
  'Garlic has natural antibacterial properties.',
  'Ginger helps relieve nausea and motion sickness.',
  'Turmeric contains curcumin, which has strong anti-inflammatory properties.',
  'Milk is a major dietary source of calcium for strong bones.',
  'Eggs are one of the most complete sources of dietary protein.',
  'Oily fish are rich in omega-3 fatty acids, which support brain health.',
  'Dates are rich in natural fiber, potassium, and iron.',
  'Pomegranates contain roughly three times more antioxidants than green tea.',
  'Extra-virgin olive oil is widely recognized as a heart-healthy fat.',
  'Excessive added sugar intake raises the risk of type 2 diabetes.',
  'Too much dietary sodium can raise blood pressure.',
  'Walking 30 minutes a day significantly lowers the risk of heart disease.',
  'Laughter triggers endorphins, acting as a natural painkiller.',
  'Chronic stress has been scientifically linked to premature graying of hair.',
  'Blue light from screens at night can suppress melatonin and disrupt sleep.',
  'Adults generally need 7–9 hours of sleep for optimal brain function.',
  'Dehydration is a very common trigger for headaches.',
  'Morning sunlight helps the body synthesize Vitamin D.',
  'Earth orbits the Sun at roughly 107,000 km/h.',
  'Earth completes one rotation on its axis roughly every 24 hours.',
  'Moonlight is actually sunlight reflected off the Moon’s surface.',
  'Stars generate their own light through nuclear fusion.',
  'The Sun is a medium-sized star (yellow dwarf).',
  'The Milky Way galaxy contains over 100 billion stars.',
  'A black hole’s gravity is so strong that not even light can escape.',
  'Mars is called the "Red Planet" because of iron oxide dust on its surface.',
  'Venus is the hottest planet in our solar system at around 465°C.',
  'Saturn’s famous rings are made mostly of ice and rock particles.',
  'Jupiter is the largest planet in our solar system — over 1,300 Earths could fit inside it.',
  'Mercury is the closest planet to the Sun.',
  'Neptune has the fastest winds in the solar system, reaching 2,100 km/h.',
  'Earth is the only known planet confirmed to support life.',
  'Without oxygen, a human can typically survive only about 3 minutes.',
  'Survival rule of threes: 3 minutes without air, 3 days without water, 3 weeks without food.',
  'Human blood is classified into 4 main groups: A, B, AB, and O.',
  'O-negative is the universal red-cell blood donor.',
  'AB-positive is the universal red-cell blood recipient.',
  'Platelets help blood clot to stop bleeding.',
  'White blood cells defend the body against infections.',
  'Hemoglobin uses iron to carry oxygen and gives blood its red color.',
  'Healthy kidneys filter roughly 180 liters of blood fluid each day.',
  'The liver is the largest internal organ in the human body.',
  'Human lungs contain around 300 million tiny air sacs called alveoli.',
  'A sneeze can expel droplets at speeds up to 160 km/h.',
  'Coughing is a natural reflex to clear germs and irritants from the airways.',
  'Fever is part of the body’s immune response to fight infections.',
  'Antibiotics treat bacterial infections, not viruses.',
  'Vaccines train the immune system before a disease strikes.',
  'Penicillin, the first antibiotic, was discovered by Alexander Fleming in 1928.',
  'X-rays were discovered by Wilhelm Röntgen in 1895.',
  'Isaac Newton published his law of universal gravitation in 1687.',
  'Albert Einstein’s E=mc² shows the equivalence of mass and energy.',
  'Electricity is the flow of electric charge, usually carried by electrons.',
  'Every magnet has two poles: north and south.',
  'The speed of sound in dry air at 20°C is about 343 m/s.',
  'Sound cannot travel through a vacuum because it needs a medium.',
  'Different colors correspond to different wavelengths of visible light.',
  'Rainbows form when sunlight refracts and reflects inside water droplets.',
  'Snowflakes naturally form six-sided hexagonal crystal structures.',
  'Deserts are hot by day and cold at night because dry sand loses heat quickly.',
];

// ---------------- Hijri (Kuwaiti algorithm) ----------------
function gregorianToJDN(y, m, d) {
  if (m <= 2) { y -= 1; m += 12; }
  const A = Math.floor(y / 100);
  const B = 2 - A + Math.floor(A / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524;
}
function islamicToJDN(y, m, d) {
  return d + Math.ceil(29.5 * (m - 1)) + (y - 1) * 354 + Math.floor((3 + 11 * y) / 30) + 1948439.5 - 1;
}
function jdnToIslamic(jdn) {
  // Inverse of islamicToJDN, with adjustment loops so it always agrees with
  // the forward function (the closed-form year estimate can be off by ±1).
  const jd = Math.floor(jdn) + 0.5;
  let year = Math.floor((30 * (jd - 1948439.5)) / 10631);
  while (islamicToJDN(year + 1, 1, 1) <= jd) year++;
  while (islamicToJDN(year, 1, 1) > jd) year--;
  let month = 1;
  while (month < 12 && islamicToJDN(year, month + 1, 1) <= jd) month++;
  const day = Math.floor(jd - islamicToJDN(year, month, 1) + 1);
  return { y: year, m: month, d: day };
}
function jdnToGregorian(jd) {
  let l = Math.floor(jd) + 68569;
  const n = Math.floor((4 * l) / 146097);
  l = l - Math.floor((146097 * n + 3) / 4);
  const i = Math.floor((4000 * (l + 1)) / 1461001);
  l = l - Math.floor((1461 * i) / 4) + 31;
  const j = Math.floor((80 * l) / 2447);
  const d = l - Math.floor((2447 * j) / 80);
  l = Math.floor(j / 11);
  const m = j + 2 - 12 * l;
  const y = 100 * (n - 49) + i + l;
  return { y, m, d };
}
const HIJRI_MONTHS = ['Muharram', 'Safar', "Rabi-ul-Awwal", "Rabi-us-Sani", 'Jumada-ul-Awwal', 'Jumada-us-Sani', 'Rajab', "Sha'ban", 'Ramadan', 'Shawwal', "Zil-Qad", "Zil-Hajj"];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WEEKDAYS_UR = { Sunday: 'Itwaar', Monday: 'Peer', Tuesday: 'Mangal', Wednesday: 'Budh', Thursday: 'Jumeraat', Friday: "Jumma", Saturday: 'Hafta' };
function weekdayOfJDN(jdn) { return WEEKDAYS[(Math.floor(jdn) + 1) % 7]; }
function hijriToday() {
  const n = pkNow();
  return jdnToIslamic(gregorianToJDN(n.getFullYear(), n.getMonth() + 1, n.getDate()));
}
function pad2(n) { return String(n).padStart(2, '0'); }

// ---------------- Shared feature helpers ----------------

function qiblaBearing(lat1, lon1) {
  const la1 = lat1 * Math.PI / 180, la2 = 21.4225 * Math.PI / 180;
  const dl = (39.8262 - lon1) * Math.PI / 180;
  const x = Math.sin(dl);
  const y = Math.cos(la1) * Math.tan(la2) - Math.sin(la1) * Math.cos(dl);
  let deg = Math.atan2(x, y) * 180 / Math.PI;
  return (deg + 360) % 360;
}
const WINDS = ['N (North)', 'NNE', 'NE (Northeast)', 'ENE', 'E (East)', 'ESE', 'SE (Southeast)', 'SSE', 'S (South)', 'SSW', 'SW (Southwest)', 'WSW', 'W (West)', 'WNW', 'NW (Northwest)', 'NNW'];

async function randomHadithText() {
  const books = [
    ['bukhari', 3000], ['muslim', 2000], ['tirmidhi', 2000],
    ['abudawud', 2000], ['nasai', 2000], ['ibnmajah', 1500],
  ];
  let lastErr = null;
  for (let i = 0; i < 4; i++) {
    try {
      const [bk, mx] = books[Math.floor(Math.random() * books.length)];
      const h = await getHadith(bk, 1 + Math.floor(Math.random() * mx));
      const body = h.english || h.urdu || h.arabic || '';
      if (body) return { title: h.book, number: h.number, body };
    } catch (e) { lastErr = e; }
  }
  // built-in fallback (famous, authentic)
  return {
    title: 'Sahih al-Bukhari', number: 1,
    body: 'Actions are judged by intentions, and every person will get what they intended.',
  };
}

const HADITH_BOOKS_FALLBACK = null;

const HAJJ_GUIDE = `🕋 *HAJJ — Step-by-Step Guide*

*1. Ihram (8 Dhu al-Hijjah)*
Ghusl before Meeqat, two white sheets (for men), make intention + Talbiyah: "Labbaik Allahumma Labbaik..."

*2. Tawaf al-Qudum*
7 counter-clockwise circuits around the Kaaba with dua, followed by 2 rak'ah nafl behind Maqam Ibrahim.

*3. Sa'i (Safa & Marwah)*
7 laps between Safa and Marwah (men jog briskly between the green markers).

*4. Mina (Night of 8 Dhu al-Hijjah)*
Stay in Mina and pray the 5 daily prayers.

*5. Arafat (9 Dhu al-Hijjah) — Pillar of Hajj*
Combine Dhuhr & Asr, stand at Arafat making dua and istighfar. Fasting is recommended for non-pilgrims.

*6. Muzdalifah (Night of 9th)*
Combine Maghrib & Isha, stay under the open sky, collect 49 or 70 pebbles.

*7. Rami (10–12 Dhu al-Hijjah)*
On the 10th, stone Jamrat al-Aqabah (7 pebbles), offer sacrifice (Qurbani), then shave/trim hair (exit Ihram).

*8. Tawaf al-Ifadah & Farewell Tawaf*
Perform Tawaf al-Ifadah + Sa'i (10–12th), and Tawaf al-Wida before departing Makkah.

🤲 May Allah accept everyone's Hajj. Ameen.`;

const UMRAH_GUIDE = `🕋 *UMRAH — Quick Guide*

*1. Ihram* — Enter Ihram at Meeqat with intention + Talbiyah
*2. Tawaf* — 7 circuits around the Kaaba + 2 rak'ah nafl
*3. Sa'i* — 7 laps between Safa and Marwah
*4. Halq / Qasr* — Shave head or trim hair

✅ Umrah complete! Keep reciting dua and dhikr at every step.`;

const WUDU_STEPS = `💧 *How to Perform Wudu (Ablution)*

1. Make intention (niyyah) in your heart
2. Say Bismillah and wash both hands up to the wrists 3 times
3. Rinse your mouth thoroughly 3 times
4. Sniff water into your nostrils and blow it out 3 times
5. Wash your entire face 3 times (forehead to chin)
6. Wash both arms up to the elbows 3 times (right first)
7. Wipe your head once with wet hands (Masah)
8. Wipe the inside and back of your ears once
9. Wash both feet up to the ankles 3 times (right first)

🤲 Reciting the dua after Wudu is recommended.`;

const GHUSL_STEPS = `🚿 *How to Perform Ghusl (Ritual Bath)*

1. Make intention (niyyah) for purification
2. Say Bismillah and wash both hands
3. Wash the private parts, then perform Wudu (delay washing feet if desired)
4. Pour water over your head 3 times, reaching the roots of the hair
5. Pour water over your right shoulder 3 times, then your left shoulder 3 times
6. Pour water over your entire body so no spot remains dry
7. Wash your feet last to complete Ghusl

✅ Obligatory acts (Fard): rinse mouth, rinse nose, and wash the entire body.`;

function mathProblem(level) {
  const r = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  if (level === 'easy') {
    const a = r(5, 50), b = r(5, 50), op = Math.random() < 0.5 ? '+' : '-';
    return { q: `${a} ${op} ${b}`, a: op === '+' ? a + b : a - b };
  }
  if (level === 'hard') {
    const kind = Math.floor(Math.random() * 3);
    if (kind === 0) { const a = r(12, 30), b = r(12, 30); return { q: `${a} × ${b}`, a: a * b }; }
    if (kind === 1) { const a = r(2, 15); return { q: `${a}²`, a: a * a }; }
    const b = r(3, 12), a = b * r(3, 12);
    return { q: `${a} ÷ ${b}`, a: a / b };
  }
  const op = ['+', '-', '×'][Math.floor(Math.random() * 3)];
  const a = r(10, 99), b = r(10, 99);
  if (op === '×') { const x = r(3, 12), y = r(3, 12); return { q: `${x} × ${y}`, a: x * y }; }
  return { q: `${a} ${op} ${b}`, a: op === '+' ? a + b : a - b };
}

// ---------------- HANDLERS ----------------

export const HANDLERS = {
  // 1. Qibla
  qibla: async (ctx, query) => {
    try {
      const city = (query || '').trim();
      if (!city) { await send(ctx, `🧭 *Qibla Direction*\n\nUsage: *${ctx.prefix}qibla <city>*\nExample: *${ctx.prefix}qibla Lahore*`); return; }
      const g = await fetchJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1`);
      const loc = g?.results?.[0];
      if (!loc) { await send(ctx, `😕 "${city}" not found. Try a major city, e.g., *${ctx.prefix}qibla Karachi*`); return; }
      const deg = qiblaBearing(loc.latitude, loc.longitude);
      const wind = WINDS[Math.round(deg / 22.5) % 16];
      await send(ctx, `🧭 *Qibla Direction — ${loc.name}${loc.country ? ', ' + loc.country : ''}*\n\n📐 *${deg.toFixed(1)}°* — ${wind}\n\n🕋 Face the Kaaba for prayer. Calibrate your phone's compass for best accuracy.`);
    } catch (e) { await send(ctx, '😟 Could not fetch Qibla direction. Check your connection or city name and try again.'); }
  },
  qibladir: 'qibla',

  // 2. Zakat
  zakat: async (ctx, query) => {
    try {
      const parts = (query || '').trim().split(/\s+/).filter(Boolean);
      if (parts.length < 4) {
        await send(ctx, `💰 *Zakat Calculator*\n\nUsage: *${ctx.prefix}zakat <cash> <gold_tola> <silver_tola> <debts>*\nAll amounts in PKR.\nExample: *${ctx.prefix}zakat 500000 2 5 100000*`);
        return;
      }
      const [cash, goldT, silvT, debts] = parts.map(Number);
      if (parts.some(p => isNaN(Number(p)) || Number(p) < 0)) {
        await send(ctx, '⚠️ Enter positive numbers for all four values.\nExample: *' + ctx.prefix + 'zakat 500000 2 5 100000*');
        return;
      }
      let goldTola = 285000, silvTola = 3400, src = 'estimated';
      try {
        const csvAu = await fetchText('https://stooq.com/q/l/?s=xauusd&f=sd2t2ohlcv&h&e=csv');
        const csvAg = await fetchText('https://stooq.com/q/l/?s=xagusd&f=sd2t2ohlcv&h&e=csv');
        const fx = await fetchJson('https://open.er-api.com/v6/latest/USD');
        const au = parseFloat(csvAu.trim().split('\n')[1].split(',')[6]);
        const ag = parseFloat(csvAg.trim().split('\n')[1].split(',')[6]);
        const pkr = fx?.rates?.PKR;
        if (au > 0 && ag > 0 && pkr > 0) {
          goldTola = (au / 31.1035) * 11.6638 * pkr;
          silvTola = (ag / 31.1035) * 11.6638 * pkr;
          src = 'live rate';
        }
      } catch (e) { /* fallback rates */ }
      const nisab = (silvTola / 11.6638) * 612.36; // 612.36g silver
      const total = cash + goldT * goldTola + silvT * silvTola - debts;
      let out = `💰 *Zakat Calculation* (${src})\n\n`;
      out += `🥇 Gold: ${fmtNum(goldT)} tola × ${fmtNum(Math.round(goldTola))} = *${fmtNum(Math.round(goldT * goldTola))}*\n`;
      out += `🥈 Silver: ${fmtNum(silvT)} tola × ${fmtNum(Math.round(silvTola))} = *${fmtNum(Math.round(silvT * silvTola))}*\n`;
      out += `💵 Cash: *${fmtNum(cash)}*\n➖ Debts: *${fmtNum(debts)}*\n`;
      out += `━━━━━━━━━━━━\n📊 Net wealth: *${fmtNum(Math.round(Math.max(total, 0)))} PKR*\n📏 Nisab (612g silver): *${fmtNum(Math.round(nisab))} PKR*\n\n`;
      if (total >= nisab && total > 0) {
        out += `✅ Zakat is due!\n🕌 *Zakat (2.5%): ${fmtNum(Math.round(total * 0.025))} PKR*`;
      } else {
        out += `ℹ️ Below Nisab — Zakat is not due.\n(May Allah bless your wealth. Ameen)`;
      }
      await send(ctx, out);
    } catch (e) { await send(ctx, '😟 Could not calculate Zakat. Please try again.'); }
  },
  zakatcalc: 'zakat',

  // 3. Hajj / Umrah
  hajj: async (ctx, query) => {
    try { await send(ctx, (/^umrah/i.test((query || '').trim())) ? UMRAH_GUIDE : HAJJ_GUIDE); }
    catch (e) { await send(ctx, '😟 Could not load the guide.'); }
  },
  umrah: async (ctx, query) => {
    try { await send(ctx, UMRAH_GUIDE); }
    catch (e) { await send(ctx, '😟 Could not load the guide.'); }
  },

  // 4. Seerah quiz
  seerahquiz: async (ctx, query) => {
    try {
      const q = (query || '').trim().toLowerCase();
      const d = readDeen();
      d.seerah = d.seerah || {};
      const me = d.seerah[ctx.sender] || { score: 0, played: 0 };
      const letters = ['a', 'b', 'c', 'd'];
      const pend = getPending(ctx.from);
      if (pend && pend.kind === 'seerah' && letters.includes(q)) {
        const item = SEERAH_QUIZ[pend.idx];
        const correct = letters[item.a];
        me.played += 1;
        let msg;
        if (q === correct) { me.score += 1; msg = `✅ *Correct!* MashaAllah 🌙`; }
        else msg = `❌ Incorrect. Correct answer: *${correct.toUpperCase()} — ${item.o[item.a]}*`;
        d.seerah[ctx.sender] = me; saveDeen(d); clearPending(ctx.from);
        await send(ctx, `${msg}\n\n📊 Your score: *${me.score}/${me.played}*\n\nNext question: *${ctx.prefix}seerah*`);
        return;
      }
      const idx = Math.floor(Math.random() * SEERAH_QUIZ.length);
      const item = SEERAH_QUIZ[idx];
      setPending(ctx.from, { kind: 'seerah', idx });
      await send(ctx, `🌙 *Seerah Quiz*\n\n❓ ${item.q}\n\nA) ${item.o[0]}\nB) ${item.o[1]}\nC) ${item.o[2]}\nD) ${item.o[3]}\n\nAnswer: *${ctx.prefix}seerah a* (or b/c/d)\n📊 Score: ${me.score}/${me.played}`);
    } catch (e) { await send(ctx, '😟 Could not load the quiz. Please try again.'); }
  },
  seerah: 'seerahquiz',

  // 5. Hifz tracker
  hifz: async (ctx, query) => {
    try {
      const q = (query || '').trim().toLowerCase();
      const d = readDeen();
      d.hifz = d.hifz || {};
      const me = d.hifz[ctx.sender] || { idx: 0 };
      if (q === 'done') {
        me.idx += 1; d.hifz[ctx.sender] = me; saveDeen(d);
        await send(ctx, `✅ *MashaAllah!* Ayah #${me.idx} memorized.\n\n📖 Total memorized: *${me.idx}/${HIFZ_AYAHS.length}*\nNext ayah: *${ctx.prefix}hifz*`);
        return;
      }
      if (q === 'status') {
        await send(ctx, `📖 *Hifz Tracker*\n\nAyahs memorized: *${me.idx}/${HIFZ_AYAHS.length}*\n${me.idx >= HIFZ_AYAHS.length ? '🎉 Completed! MashaAllah!' : `Next: *${ctx.prefix}hifz*`}`);
        return;
      }
      if (q) { await send(ctx, `📖 *Hifz Tracker*\n\n*${ctx.prefix}hifz* — next ayah\n*${ctx.prefix}hifz done* — mark memorized\n*${ctx.prefix}hifz status* — view progress`); return; }
      const ay = HIFZ_AYAHS[me.idx % HIFZ_AYAHS.length];
      await send(ctx, `📖 *Hifz — Ayah #${(me.idx % HIFZ_AYAHS.length) + 1}*\n\n${ay.ar}\n\n💬 ${ay.ur}\n📚 _${ay.ref}_\n\nWhen memorized, reply: *${ctx.prefix}hifz done*`);
    } catch (e) { await send(ctx, '😟 Could not load Hifz tracker.'); }
  },
  memorize: 'hifz',

  // 6. Hadith of the day
  hadithday: async (ctx, query) => {
    try {
      const q = (query || '').trim().toLowerCase();
      const d = readDeen();
      d.hadithSubs = d.hadithSubs || {};
      if (q === 'on' || q === 'subscribe') {
        d.hadithSubs[ctx.from] = true; saveDeen(d);
        await send(ctx, '✅ *Daily Hadith ON!* You will receive a Hadith every morning at 8:00 AM. To turn off: *' + ctx.prefix + 'hadithday off*');
        return;
      }
      if (q === 'off' || q === 'unsubscribe') {
        delete d.hadithSubs[ctx.from]; saveDeen(d);
        await send(ctx, '🔕 Daily Hadith turned off. Re-enable anytime with *' + ctx.prefix + 'hadithday on*.');
        return;
      }
      if (q) { await send(ctx, `📜 *Hadith of the Day*\n\n*${ctx.prefix}hadithday* — get a hadith now\n*${ctx.prefix}hadithday on* — daily at 8:00 AM\n*${ctx.prefix}hadithday off* — unsubscribe`); return; }
      const h = await randomHadithText();
      await send(ctx, `📜 *Hadith of the Day*\n📚 ${h.title} — #${h.number}\n\n${h.body.length > 900 ? h.body.slice(0, 900) + '…' : h.body}\n\nSubscribe daily: *${ctx.prefix}hadithday on*`);
    } catch (e) { await send(ctx, '😟 Could not load Hadith. Please try again shortly.'); }
  },
  dailyhadith: 'hadithday',

  // 7. Hijri calendar
  hijrical: async (ctx, query) => {
    try {
      const q = (query || '').trim();
      if (!q) { await send(ctx, `📅 *Hijri Calendar*\n\n*${ctx.prefix}hijrical <YYYY-MM-DD>* — Gregorian to Hijri\n*${ctx.prefix}hijrical h <1447-1-1>* — Hijri to Gregorian\nExample: *${ctx.prefix}hijrical 2026-10-12*`); return; }
      if (/^h\s/i.test(q)) {
        const m = q.slice(1).trim().match(/^(\d{1,4})-(\d{1,2})-(\d{1,2})$/);
        if (!m) { await send(ctx, `⚠️ Format: *${ctx.prefix}hijrical h 1447-1-1*`); return; }
        const [hy, hm, hd] = [Number(m[1]), Number(m[2]), Number(m[3])];
        if (hm < 1 || hm > 12 || hd < 1 || hd > 30) { await send(ctx, '⚠️ Enter a Hijri month between 1–12 and day between 1–30.'); return; }
        const jdn = islamicToJDN(hy, hm, hd);
        const g = jdnToGregorian(jdn);
        const wd = weekdayOfJDN(jdn);
        await send(ctx, `📅 *Hijri → Gregorian*\n\n🕌 ${hd} ${HIJRI_MONTHS[hm - 1]} ${hy} AH\n📆 ${g.y}-${pad2(g.m)}-${pad2(g.d)}\n🗓️ Day: ${wd}`);
        return;
      }
      const m = q.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
      if (!m) { await send(ctx, `⚠️ Format: *${ctx.prefix}hijrical 2026-10-12*`); return; }
      const [gy, gm, gd] = [Number(m[1]), Number(m[2]), Number(m[3])];
      const jdn = gregorianToJDN(gy, gm, gd);
      const h = jdnToIslamic(jdn);
      const wd = weekdayOfJDN(jdn);
      await send(ctx, `📅 *Gregorian → Hijri*\n\n📆 ${gy}-${pad2(gm)}-${pad2(gd)}\n🕌 ${h.d} ${HIJRI_MONTHS[h.m - 1]} ${h.y} AH\n🗓️ Day: ${wd}`);
    } catch (e) { await send(ctx, '😟 Could not convert date.'); }
  },
  dateconvert: 'hijrical',

  // 8. Ramadan
  ramadan: async (ctx, query) => {
    try {
      const city = (query || '').trim();
      const h = hijriToday();
      let targetY = h.y;
      if (h.m < 9) { /* Ramadan later this Hijri year */ }
      else if (h.m === 9) {
        const jdn = islamicToJDN(targetY, 9, 1);
        const g = jdnToGregorian(jdn);
        await send(ctx, `🌙 *Ramadan Mubarak!* We are in the blessed month of Ramadan.\n\n🕌 Today: ${h.d} Ramadan ${h.y} AH (${g.y}-${pad2(g.m)}-${pad2(g.d)})`);
        if (city) {
          try {
            const p = await getPrayerTimes(city);
            await send(ctx, `⏰ *${p.city} — Suhoor & Iftar*\n🌅 Suhoor ends (Fajr): *${p.timings.Fajr}*\n🌇 Iftar (Maghrib): *${p.timings.Maghrib}*`);
          } catch (e) { await send(ctx, `😕 Could not find prayer times for "${city}".`); }
        }
        return;
      } else { targetY = h.y + 1; /* Ramadan next Hijri year */ }
      const jdnR = islamicToJDN(targetY, 9, 1);
      const gR = jdnToGregorian(jdnR);
      const n = pkNow();
      const days = Math.round((Date.UTC(gR.y, gR.m - 1, gR.d) - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / 86400000);
      let out = `🌙 *Ramadan Countdown*\n\n📅 1 Ramadan ${targetY} AH: *${gR.y}-${pad2(gR.m)}-${pad2(gR.d)}*\n⏳ Remaining: *${days} days*\n\n🤲 May Allah allow us to reach Ramadan and benefit from its blessings.`;
      if (city) {
        try {
          const p = await getPrayerTimes(city);
          out += `\n\n⏰ *${p.city} — Today's Times*\n🌅 Suhoor ends (Fajr): *${p.timings.Fajr}*\n🌇 Iftar (Maghrib): *${p.timings.Maghrib}*`;
        } catch (e) { out += `\n\n😕 Could not find prayer times for "${city}".`; }
      }
      await send(ctx, out);
    } catch (e) { await send(ctx, '😟 Could not load Ramadan countdown.'); }
  },
  ramzan: 'ramadan',

  // 9. Dhikr counter
  dhikr: async (ctx, query) => {
    try {
      const q = (query || '').trim();
      const d = readDeen();
      d.dhikr = d.dhikr || {};
      const me = d.dhikr[ctx.sender] || { counters: {}, current: null };
      const low = q.toLowerCase();
      if (!q) {
        const names = Object.keys(me.counters);
        await send(ctx, `📿 *Dhikr Counter*\n\n*${ctx.prefix}dhikr <name>* — start or select (e.g., SubhanAllah)\n*${ctx.prefix}dhikr +100* — add 100\n*${ctx.prefix}dhikr total* — view all totals\n*${ctx.prefix}dhikr reset <name>* — reset to zero\n\n${names.length ? '📿 Your counters: ' + names.map(n => `${n} (${fmtNum(me.counters[n])})`).join(', ') : 'No dhikr counters started yet.'}`);
        return;
      }
      if (low === 'total') {
        const names = Object.keys(me.counters);
        if (!names.length) { await send(ctx, '📿 No dhikr recorded yet. Start with *' + ctx.prefix + 'dhikr SubhanAllah*.'); return; }
        const tot = names.reduce((s, n) => s + me.counters[n], 0);
        await send(ctx, `📿 *Dhikr Totals*\n\n${names.map(n => `• ${n}: *${fmtNum(me.counters[n])}*`).join('\n')}\n━━━━━━━━━━━━\n📊 Grand total: *${fmtNum(tot)}*`);
        return;
      }
      if (low.startsWith('reset')) {
        const name = q.slice(5).trim() || me.current;
        if (!name || !(name in me.counters)) { await send(ctx, '⚠️ Which dhikr should I reset? Example: *' + ctx.prefix + 'dhikr reset SubhanAllah*'); return; }
        me.counters[name] = 0; d.dhikr[ctx.sender] = me; saveDeen(d);
        await send(ctx, `🔄 Reset *${name}* counter to zero.`);
        return;
      }
      const addM = q.match(/^\+?(\d+)$/);
      if (addM) {
        const n = Number(addM[1]);
        const name = me.current;
        if (!name) { await send(ctx, `⚠️ Select a dhikr first: *${ctx.prefix}dhikr SubhanAllah*`); return; }
        me.counters[name] = (me.counters[name] || 0) + n;
        d.dhikr[ctx.sender] = me; saveDeen(d);
        await send(ctx, `📿 *${name}*: +${fmtNum(n)} → *${fmtNum(me.counters[name])}* total\n\nAdd more: *${ctx.prefix}dhikr +100*`);
        return;
      }
      const name = q;
      me.counters[name] = me.counters[name] || 0;
      me.current = name;
      d.dhikr[ctx.sender] = me; saveDeen(d);
      await send(ctx, `📿 Selected *${name}*! Count: *${fmtNum(me.counters[name])}*\n\nAdd counts: *${ctx.prefix}dhikr +100* or *${ctx.prefix}dhikr 100*`);
    } catch (e) { await send(ctx, '😟 Dhikr counter encountered an error.'); }
  },
  zikr: 'dhikr',

  // 10. Wudu / Ghusl
  wudu: async (ctx, query) => {
    try {
      const q = (query || '').trim().toLowerCase();
      await send(ctx, q === 'ghusl' ? GHUSL_STEPS : WUDU_STEPS + `\n\nGhusl guide: *${ctx.prefix}ghusl*`);
    } catch (e) { await send(ctx, '😟 Could not load the guide.'); }
  },
  ghusl: async (ctx, query) => {
    try { await send(ctx, GHUSL_STEPS); }
    catch (e) { await send(ctx, '😟 Could not load the guide.'); }
  },

  // 11. Dictionary
  dictionary: async (ctx, query) => {
    try {
      const word = (query || '').trim().split(/\s+/)[0];
      if (!word) { await send(ctx, `📖 *Dictionary*\n\nUsage: *.dictionary <word>*\nExample: *.dictionary beautiful*`); return; }
      const data = await fetchJson(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
      const e0 = data?.[0];
      if (!e0) { await send(ctx, `😕 "${word}" not found.`); return; }
      const phon = e0.phonetic || e0.phonetics?.find(p => p.text)?.text || '';
      const defs = (e0.meanings?.[0]?.definitions || []).slice(0, 2);
      let out = `📖 *${e0.word}*${phon ? `  (${phon})` : ''}\n`;
      out += `\n${defs.map((x, i) => `${i + 1}. ${x.definition}${x.example ? `\n   _"${x.example}"_` : ''}`).join('\n') || 'No definition found.'}`;
      await send(ctx, out);
    } catch (e) { await send(ctx, '😟 Could not load dictionary, check the word and try again.'); }
  },
  dict: 'dictionary',
  lughat: 'dictionary',

  // 12. Word of the day
  wordday: async (ctx, query) => {
    try {
      const w = WORDDAY[dayOfYearPK() % WORDDAY.length];
      await send(ctx, `📝 *Word of the Day*\n\n🔤 *${w.w}*\n💬 Meaning: ${w.en}\n✏️ Example: _"${w.ex}"_\n\nNew word tomorrow! 🌟`);
    } catch (e) { await send(ctx, '😟 Could not load today\'s word.'); }
  },
  dailyword: 'wordday',

  // 13. Spelling quiz
  spellquiz: async (ctx, query) => {
    try {
      const q = (query || '').trim().toLowerCase();
      const d = readEdu();
      d.spell = d.spell || {};
      const me = d.spell[ctx.sender] || { score: 0, played: 0 };
      const pend = getPending(ctx.from);
      if (pend && pend.kind === 'spell' && q) {
        const right = pend.word.toLowerCase();
        me.played += 1;
        let msg;
        if (q === right) { me.score += 1; msg = '✅ *Spot on!* 🎉'; }
        else msg = `❌ Incorrect. Correct spelling: *${pend.word}*`;
        d.spell[ctx.sender] = me; saveEdu(d); clearPending(ctx.from);
        await send(ctx, `${msg}\n\n📊 Score: *${me.score}/${me.played}*\n\nNext word: *${ctx.prefix}spellquiz*`);
        return;
      }
      const item = SPELL_WORDS[Math.floor(Math.random() * SPELL_WORDS.length)];
      setPending(ctx.from, { kind: 'spell', word: item.w });
      await send(ctx, `🔤 *Spelling Quiz*\n\n💡 Hint: ${item.h}\n\nType your spelling: *${ctx.prefix}spellquiz <spelling>*\n📊 Score: ${me.score}/${me.played}`);
    } catch (e) { await send(ctx, '😟 Could not load spelling quiz.'); }
  },
  spelling: 'spellquiz',

  // 14. Math quiz
  mathquiz: async (ctx, query) => {
    try {
      const q = (query || '').trim().toLowerCase();
      const d = readEdu();
      d.math = d.math || {};
      const me = d.math[ctx.sender] || { streak: 0, best: 0 };
      const pend = getPending(ctx.from);
      if (pend && pend.kind === 'math' && q !== '' && !['easy', 'medium', 'hard'].includes(q)) {
        const ans = Number(q);
        let msg;
        if (!isNaN(ans) && Math.abs(ans - pend.a) < 0.001) {
          me.streak += 1; me.best = Math.max(me.best, me.streak);
          msg = `✅ *Correct!* 🔥 Streak: *${me.streak}*`;
        } else {
          me.streak = 0;
          msg = `❌ Incorrect. Correct answer: *${pend.a}* — streak reset, try again!`;
        }
        d.math[ctx.sender] = me; saveEdu(d); clearPending(ctx.from);
        await send(ctx, `${msg}\n🏆 Best streak: ${me.best}\n\nNext question: *${ctx.prefix}mathquiz medium*`);
        return;
      }
      const level = ['easy', 'medium', 'hard'].includes(q) ? q : 'medium';
      const p = mathProblem(level);
      setPending(ctx.from, { kind: 'math', a: p.a });
      await send(ctx, `🧮 *Maths Quiz* (${level})\n\n❓ ${p.q} = ?\n\nAnswer: *${ctx.prefix}mathquiz <answer>*\n🔥 Streak: ${me.streak} | 🏆 Best: ${me.best}`);
    } catch (e) { await send(ctx, '😟 Could not load Maths quiz.'); }
  },
  ganit: 'mathquiz',

  // 15. Science fact
  sciencefact: async (ctx, query) => {
    try {
      const q = (query || '').trim();
      const n = Number(q);
      let idx;
      if (q && Number.isInteger(n) && n >= 1 && n <= SCIENCE_FACTS.length) idx = n - 1;
      else idx = Math.floor(Math.random() * SCIENCE_FACTS.length);
      await send(ctx, `🔬 *Science Fact #${idx + 1}*\n\n${SCIENCE_FACTS[idx]}\n\nGet a specific fact: *${ctx.prefix}science 42*`);
    } catch (e) { await send(ctx, '😟 Could not load science fact.'); }
  },
  science: 'sciencefact',

  sciencequiz: async (ctx, query) => {
    try {
      const q = (query || '').trim().toLowerCase();
      const d = readEdu();
      d.sciquiz = d.sciquiz || {};
      const me = d.sciquiz[ctx.sender] || { score: 0, played: 0 };
      const letters = ['a', 'b', 'c', 'd'];
      const pend = getPending(ctx.from);
      if (pend && pend.kind === 'science' && letters.includes(q)) {
        const item = SCIENCE_QUIZ[pend.idx];
        const correct = letters[item.a];
        me.played += 1;
        let msg;
        if (q === correct) { me.score += 1; msg = `✅ *Correct!* Awesome 🔬`; }
        else msg = `❌ Incorrect. Correct answer: *${correct.toUpperCase()} — ${item.o[item.a]}*`;
        d.sciquiz[ctx.sender] = me; saveEdu(d); clearPending(ctx.from);
        await send(ctx, `${msg}\n\n📊 Your score: *${me.score}/${me.played}*\n\nNext question: *${ctx.prefix}sciencequiz*`);
        return;
      }
      const idx = Math.floor(Math.random() * SCIENCE_QUIZ.length);
      const item = SCIENCE_QUIZ[idx];
      setPending(ctx.from, { kind: 'science', idx });
      await send(ctx, `🔬 *Science Quiz*\n\n❓ ${item.q}\n\nA) ${item.o[0]}\nB) ${item.o[1]}\nC) ${item.o[2]}\nD) ${item.o[3]}\n\nAnswer: *${ctx.prefix}sciencequiz a* (or b/c/d)\n📊 Score: ${me.score}/${me.played}`);
    } catch (e) { await send(ctx, '😟 Could not load Science quiz.'); }
  },
  sciquiz: 'sciencequiz',

  // 16. On this day
  onthisday: async (ctx, query) => {
    try {
      const data = await fetchJson('https://history.muffinlabs.com/date');
      const events = (data?.data?.Events || []).slice(0, 3);
      if (!events.length) { await send(ctx, '😕 No historical events found for today.'); return; }
      const out = events.map(e => `📌 *${e.year}* — ${String(e.text).slice(0, 220)}`).join('\n\n');
      await send(ctx, `🗓️ *On This Day — ${data.date || ''}*\n\n${out}`);
    } catch (e) { await send(ctx, '😟 Could not load history. Please try again later.'); }
  },
  history: 'onthisday',

  // 17. Exam countdown
  examcount: async (ctx, query) => {
    try {
      const q = (query || '').trim();
      const d = readEdu();
      d.exams = d.exams || {};
      const mine = d.exams[ctx.sender] || [];
      if (!q) {
        if (!mine.length) { await send(ctx, `📚 *Exam Countdown*\n\nUsage: *${ctx.prefix}exam <YYYY-MM-DD> <name>*\nExample: *${ctx.prefix}exam 2026-12-15 Board Exams*`); return; }
        const n = pkNow();
        const lines = mine.map(x => {
          const days = Math.round((new Date(x.date + 'T00:00:00') - n) / 86400000);
          return `• *${x.name}* — ${x.date} (${days >= 0 ? days + ' days left' : 'completed'})`;
        });
        await send(ctx, `📚 *Your Exams*\n\n${lines.join('\n')}`);
        return;
      }
      const m = q.match(/^(\d{4}-\d{1,2}-\d{1,2})\s+(.+)$/);
      if (!m) { await send(ctx, `⚠️ Format: *${ctx.prefix}exam 2026-12-15 Board Exams*`); return; }
      const [date, name] = [m[1], m[2].slice(0, 60)];
      const n = pkNow();
      const days = Math.round((new Date(date + 'T00:00:00') - n) / 86400000);
      if (days < 0) { await send(ctx, '⚠️ That date has already passed. Enter an upcoming date.'); return; }
      mine.push({ date, name });
      d.exams[ctx.sender] = mine; saveEdu(d);
      let plan = '';
      try {
        plan = await askAI(`Create a concise 2-week study plan in English (6-8 short bullet points) for the exam "${name}" with ${days} days left.`, ctx.senderName);
      } catch (e) { plan = 'Study 3 hours daily, practice past papers, and dedicate the last 3 days to revision.'; }
      await send(ctx, `📚 *Exam Saved!*\n\n📝 ${name}\n📅 ${date}\n⏳ *${days} days left*\n\n📋 *2-Week Study Plan:*\n${String(plan).slice(0, 800)}`);
    } catch (e) { await send(ctx, '😟 Could not save exam.'); }
  },
  exam: 'examcount',

  // 18. Flashcards
  flashcards: async (ctx, query) => {
    try {
      const q = (query || '').trim();
      const d = readEdu();
      d.flash = d.flash || {};
      const mine = d.flash[ctx.sender] || [];
      const low = q.toLowerCase();
      if (low.startsWith('add ')) {
        const parts = q.slice(4).split('|');
        if (parts.length < 2 || !parts[0].trim() || !parts[1].trim()) {
          await send(ctx, `⚠️ Format: *${ctx.prefix}flash add <question> | <answer>*\nExample: *${ctx.prefix}flash add Capital of Pakistan? | Islamabad*`);
          return;
        }
        mine.push({ q: parts[0].trim().slice(0, 300), a: parts[1].trim().slice(0, 300) });
        d.flash[ctx.sender] = mine; saveEdu(d);
        await send(ctx, `✅ Flashcard #${mine.length} saved! Total: *${mine.length}*`);
        return;
      }
      if (low === 'list') {
        if (!mine.length) { await send(ctx, `🃏 No flashcards yet. Add one: *${ctx.prefix}flash add <question> | <answer>*`); return; }
        await send(ctx, `🃏 *Your Flashcards* (${mine.length})\n\n${mine.map((c, i) => `${i + 1}. ${c.q}`).join('\n')}\n\nReveal answer: *${ctx.prefix}flash ans* | Delete: *${ctx.prefix}flash del 2*`);
        return;
      }
      if (low.startsWith('del ')) {
        const n = Number(q.slice(4).trim());
        if (!Number.isInteger(n) || n < 1 || n > mine.length) { await send(ctx, `⚠️ Enter a number between 1 and ${mine.length}.`); return; }
        mine.splice(n - 1, 1);
        d.flash[ctx.sender] = mine; saveEdu(d);
        await send(ctx, `🗑️ Flashcard #${n} deleted. Remaining: *${mine.length}*`);
        return;
      }
      if (low === 'ans') {
        const pend = getPending(ctx.from);
        if (pend && pend.kind === 'flash' && pend.owner === ctx.sender) {
          clearPending(ctx.from);
          await send(ctx, `💡 *Answer:* ${pend.a}`);
        } else await send(ctx, `🃏 Draw a card first: *${ctx.prefix}flash*`);
        return;
      }
      if (!mine.length) { await send(ctx, `🃏 No flashcards yet. Add one: *${ctx.prefix}flash add <question> | <answer>*`); return; }
      const idx = Math.floor(Math.random() * mine.length);
      setPending(ctx.from, { kind: 'flash', a: mine[idx].a, owner: ctx.sender });
      await send(ctx, `🃏 *Flashcard #${idx + 1}*\n\n❓ ${mine[idx].q}\n\nReveal answer: *${ctx.prefix}flash ans*`);
    } catch (e) { await send(ctx, '😟 Flashcards encountered an error.'); }
  },
  flash: 'flashcards',

  // 19. Timetable
  timetable: async (ctx, query) => {
    try {
      const q = (query || '').trim();
      const DAYS = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
      const d = readEdu();
      d.ttable = d.ttable || {};
      const mine = d.ttable[ctx.sender] || {};
      const low = q.toLowerCase();
      if (low === 'week') {
        const keys = Object.keys(DAYS).filter(k => mine[k]?.length);
        if (!keys.length) { await send(ctx, `🗓️ Timetable is empty.\n\nSet one: *${ctx.prefix}ttable mon Math, Physics, English*`); return; }
        await send(ctx, `🗓️ *Weekly Timetable*\n\n${keys.map(k => `*${DAYS[k]}:* ${mine[k].join(', ')}`).join('\n')}`);
        return;
      }
      const m = q.match(/^([a-z]{3})\s+(.+)$/i);
      if (m && DAYS[m[1].toLowerCase()]) {
        const day = m[1].toLowerCase();
        mine[day] = m[2].split(',').map(s => s.trim()).filter(Boolean).slice(0, 10);
        d.ttable[ctx.sender] = mine; saveEdu(d);
        await send(ctx, `✅ Saved *${DAYS[day]}* timetable!\n📚 ${mine[day].join(', ')}`);
        return;
      }
      if (!q) {
        const today = pkNow().toLocaleString('en-US', { timeZone: 'Asia/Karachi', weekday: 'short' }).toLowerCase();
        const subs = (mine[today] || []);
        if (!subs.length) { await send(ctx, `🗓️ No schedule set for today (${DAYS[today]}).\n\nSet it: *${ctx.prefix}ttable ${today} Math, Physics*\nFull week: *${ctx.prefix}ttable week*`); return; }
        await send(ctx, `🗓️ *Today — ${DAYS[today]}*\n\n${subs.map((s, i) => `${i + 1}. ${s}`).join('\n')}`);
        return;
      }
      await send(ctx, `🗓️ *Timetable*\n\nSet: *${ctx.prefix}ttable <day> <subjects>*\nDays: mon, tue, wed, thu, fri, sat, sun\nExample: *${ctx.prefix}ttable mon Math, Physics, English*\n\nToday: *${ctx.prefix}ttable* | Week: *${ctx.prefix}ttable week*`);
    } catch (e) { await send(ctx, '😟 Timetable encountered an error.'); }
  },
  ttable: 'timetable',
};

// ---------------- Menu + Web + Registration ----------------

export const MENU_SECTION = `🕌 *14. Islamic Plus*
• *qibla <city>* ➔ Qibla direction degrees
• *zakat <cash gold silver debts>* ➔ Zakat calculator
• *hajj* ➔ Hajj step guide / *umrah*
• *seerah* ➔ Seerah quiz
• *hifz* ➔ Quran hifz tracker
• *hadithday* ➔ Daily hadith (on/off)
• *hijrical <date>* ➔ Gregorian ↔ Hijri
• *ramadan <city>* ➔ Ramadan countdown + Suhoor/Iftar
• *dhikr <name>* ➔ Dhikr counter
• *wudu* ➔ Wudu & Ghusl guide

📚 *15. Education*
• *dict <word>* ➔ English dictionary
• *wordday* ➔ Daily English word
• *spellquiz* ➔ Spelling game
• *mathquiz <easy|hard>* ➔ Maths practice
• *science* ➔ Daily science fact
• *onthisday* ➔ History on this day
• *exam <date> <name>* ➔ Exam countdown + plan
• *flash add <q> | <a>* ➔ Flashcards
• *ttable* ➔ Class timetable`;

export const WEB_COMMANDS = [
  { cmd: 'qibla', title: 'Qibla Direction', desc: 'Get Qibla bearing in degrees from any city', usage: 'qibla <city>', section: 'Islamic Plus' },
  { cmd: 'zakat', title: 'Zakat Calculator', desc: 'Calculate Zakat from cash, gold, silver, and debts', usage: 'zakat <cash> <gold_tola> <silver_tola> <debts>', section: 'Islamic Plus' },
  { cmd: 'hajj', title: 'Hajj / Umrah Guide', desc: 'Step-by-step Hajj and quick Umrah guide', usage: 'hajj  /  umrah', section: 'Islamic Plus' },
  { cmd: 'seerahquiz', title: 'Seerah Quiz', desc: 'Multiple-choice quiz on the Seerah ﷺ with score tracking', usage: 'seerah  /  seerah a', section: 'Islamic Plus' },
  { cmd: 'hifz', title: 'Quran Hifz Tracker', desc: 'Memorize an ayah daily and track progress', usage: 'hifz  /  hifz done  /  hifz status', section: 'Islamic Plus' },
  { cmd: 'hadithday', title: 'Daily Hadith', desc: 'Subscribe to receive a daily Hadith at 8:00 AM', usage: 'hadithday  /  hadithday on|off', section: 'Islamic Plus' },
  { cmd: 'hijrical', title: 'Hijri Calendar', desc: 'Gregorian ↔ Hijri date converter', usage: 'hijrical <YYYY-MM-DD>  /  hijrical h <1447-1-1>', section: 'Islamic Plus' },
  { cmd: 'ramadan', title: 'Ramadan Countdown', desc: 'Ramadan countdown with Suhoor/Iftar times', usage: 'ramadan <city>', section: 'Islamic Plus' },
  { cmd: 'dhikr', title: 'Dhikr Counter', desc: 'Count and save your daily dhikr', usage: 'dhikr <name>  /  dhikr +100  /  dhikr total', section: 'Islamic Plus' },
  { cmd: 'wudu', title: 'Wudu / Ghusl Guide', desc: 'Step-by-step guide for Wudu and Ghusl', usage: 'wudu  /  ghusl', section: 'Islamic Plus' },
  { cmd: 'dictionary', title: 'Dictionary', desc: 'Look up English word definitions and examples', usage: 'dict <word>', section: 'Education' },
  { cmd: 'wordday', title: 'Word of the Day', desc: 'Learn a new English word every day', usage: 'wordday', section: 'Education' },
  { cmd: 'spellquiz', title: 'Spelling Quiz', desc: 'Test your spelling on tricky words with score tracking', usage: 'spellquiz  /  spellquiz <spelling>', section: 'Education' },
  { cmd: 'mathquiz', title: 'Maths Quiz', desc: 'Quick math practice with streak tracking', usage: 'mathquiz <easy|medium|hard>  /  mathquiz <answer>', section: 'Education' },
  { cmd: 'sciencefact', title: 'Science Fact', desc: 'Discover an interesting science fact', usage: 'science  /  science <n>', section: 'Education' },
  { cmd: 'onthisday', title: 'On This Day', desc: 'Historical events that happened on this date', usage: 'onthisday', section: 'Education' },
  { cmd: 'examcount', title: 'Exam Countdown', desc: 'Exam countdown with AI-generated study plan', usage: 'exam <YYYY-MM-DD> <name>', section: 'Education' },
  { cmd: 'flashcards', title: 'Flashcards', desc: 'Create and review personal Q&A flashcards', usage: 'flash add <q> | <a>  /  flash  /  flash ans', section: 'Education' },
  { cmd: 'timetable', title: 'Class Timetable', desc: 'Save and view your weekly class schedule', usage: 'ttable <day> <subjects>  /  ttable  /  ttable week', section: 'Education' },
];

registerBatch({ MENU_SECTION, WEB_COMMANDS, HANDLERS });

// ---------------- Schedulers ----------------
// Daily hadith: every 60s, fire at 08:00 Asia/Karachi to subscribed chats.
let lastHadithDay = '';
setInterval(async () => {
  try {
    if (!botRef) return;
    const n = pkNow();
    if (n.getHours() !== 8 || n.getMinutes() !== 0) return;
    const dayKey = `${n.getFullYear()}-${n.getMonth() + 1}-${n.getDate()}`;
    if (lastHadithDay === dayKey) return;
    lastHadithDay = dayKey;
    const d = readDeen();
    const subs = Object.keys(d.hadithSubs || {});
    if (!subs.length) return;
    const h = await randomHadithText();
    const text = `📜 *Good Morning! Hadith of the Day*\n📚 ${h.title} — #${h.number}\n\n${h.body.length > 900 ? h.body.slice(0, 900) + '…' : h.body}`;
    for (const chat of subs) {
      try {
        if (typeof botRef.sendMessage === 'function') await botRef.sendMessage(chat, { text });
        else if (botRef.sock?.sendMessage) await botRef.sock.sendMessage(chat, { text });
      } catch (e) { /* one chat failing must not stop others */ }
      await new Promise(r => setTimeout(r, 800));
    }
  } catch (e) { /* scheduler never throws */ }
}, 60 * 1000).unref?.();
