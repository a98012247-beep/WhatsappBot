/**
 * Huge Library of Memes: Audio, Image, Text, Roasts & Jokes
 */

export const DESI_ROASTS = [
  "Bro, when you talk, it feels like my WiFi dropped to 1 bar. Think before you speak! 😂",
  "Your brain and a power outage have one thing in common—neither shows up when needed! 💡",
  "Where do you get this much confidence? Lend me $2 worth of it! 💸",
  "If overthinking were an Olympic sport, you'd win Gold every single year! 🥇",
  "Listening to you feels like my phone is at 1% battery with no charger in sight! 🔋",
  "Honestly, the world looks so much more peaceful when you stay quiet! 🤫",
  "Your brain is running on 2G speed in a 5G era—time for a software update! 📱",
  "You use more filters in your stories than on your camera! 📸",
  "When you were born, the doctor probably didn't say congrats—he apologized! 👶",
  "Seeing you angry makes even a mosquito laugh like, 'What's he gonna do?' 🦟",
  "Did you sign a contract to poke your nose into every single conversation? 🦵",
  "After reading your poetry, Shakespeare probably rolled over in his grave! 📜",
  "If you put half that brainpower into studying or work, you'd be rivaling Elon Musk by now! 🚀",
  "Your personality is just like a WhatsApp status—nobody remembers it after 24 hours! ⏳",
  "You look innocent enough, but your moves scream seasoned mischief! 🕵️"
];

export const FUNNY_CHUTKULAY = [
  "Teacher: If you have 10 mangoes and give 4 away, what are you left with?\nStudent: Depression, sir—why did I give away 4 mangoes?! 😂",
  "Wife: Honey, what would you do if I got lost?\nHusband: Put an ad in the paper saying, 'Whoever finds her, keep her—no returns!' 🤣",
  "Doctor: You should walk 5 kilometers every day.\nPatient: Doc, in 5 days I'll be in another city—how do I walk back? 🏃‍♂️",
  "Customer: How much is this fan?\nShopkeeper: $50.\nCustomer: Turn down the breeze a little and make it $30! 💨",
  "Teacher: What comes once a year and twice a month?\nStudent: Sir, my dad being in a good mood! 🤦‍♂️",
  "Friend 1: Last night I dreamed I became a billionaire!\nFriend 2: Then what happened?\nFriend 1: Mom woke me up and told me to turn off the water pump! 🪣",
  "Judge: You've been caught stealing 10 times in 3 years!\nThief: Your Honor, at least appreciate my loyalty as your most regular customer! ⚖️",
  "Wife: Before marriage you used to follow me everywhere!\nHusband: Well, a jailer also follows the prisoner everywhere! 🔒",
  "Friend 1: Yesterday my cat caught a mouse and apologized!\nFriend 2: Why?\nFriend 1: She said, 'Sorry bro, I'm fasting today!' 🐱",
  "Teacher: Which is the oldest language in the world?\nStudent: Mother tongue, sir!\nTeacher: Why?\nStudent: Because since the dawn of time, men barely got a chance to speak! 🤐"
];

export const MEME_TEMPLATES = [
  { name: 'Cheems Doge', url: 'https://i.imgflip.com/43a45p.png', caption: 'Sad Life Bro 🥺' },
  { name: 'Chad Sigma', url: 'https://i.imgflip.com/5ccl14.jpg', caption: 'Average AwaxBot Enjoyer 🗿' },
  { name: 'Disaster Girl', url: 'https://i.imgflip.com/23ls.jpg', caption: 'Started drama in the group and quietly left 🔥' },
  { name: 'Distracted Boyfriend', url: 'https://i.imgflip.com/1ur9b0.jpg', caption: 'Old friend vs New Group 👫' },
  { name: 'Drake Hotline Bling', url: 'https://i.imgflip.com/30b1gx.jpg', caption: 'Studying ❌ Chatting with the bot ✔️' },
  { name: 'Two Buttons', url: 'https://i.imgflip.com/1g8my4.jpg', caption: 'Go to sleep vs Watch reels at 3 AM 🔘' },
  { name: 'Bernie Asking Again', url: 'https://i.imgflip.com/3oevdk.jpg', caption: 'I am once again asking for a hotspot 📱' },
  { name: 'Woman Yelling at Cat', url: 'https://i.imgflip.com/345v97.jpg', caption: 'Mom scolding vs Me eating snacks 🐱' },
  { name: 'Babu Rao Hera Pheri', url: 'https://i.imgflip.com/4t0m5.jpg', caption: 'Take me away already! 👓' },
  { name: 'Akshay Kumar Scheme', url: 'https://i.imgflip.com/28j0te.jpg', caption: 'Double your money in 21 days! 💰' }
];

/**
 * Fetch a fresh viral meme from Reddit / Public Meme API
 */
export async function getViralMeme() {
  const subreddits = ['memes', 'dankmemes', 'wholesomememes', 'me_irl'];
  const randomSub = subreddits[Math.floor(Math.random() * subreddits.length)];

  try {
    const res = await fetch(`https://meme-api.com/gimme/${randomSub}`, {
      signal: AbortSignal.timeout(4500),
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    if (res.ok) {
      const data = await res.json();
      if (data.url && !data.nsfw) {
        return {
          title: data.title || 'Fresh Viral Meme 😂',
          url: data.url,
          author: data.author || 'Reddit',
          subreddit: data.subreddit || randomSub
        };
      }
    }
  } catch (e) {
    console.warn('Meme API notice:', e.message);
  }

  // Fallback to internal curated meme templates
  const fallback = MEME_TEMPLATES[Math.floor(Math.random() * MEME_TEMPLATES.length)];
  return {
    title: fallback.name,
    url: fallback.url,
    author: 'AwaisxBot Meme Vault',
    subreddit: 'DesiMemes'
  };
}

/**
 * Get Random Roast (AI-powered for unlimited variety, list as fallback)
 */
export async function getMemeRoast(targetName = '', senderId = null) {
  // Try AI for a fresh roast
  try {
    const { askAI } = await import('./ai.js');
    const prompt = targetName
      ? `Write a funny, light-hearted roast for "${targetName}" in English (2-3 lines, witty, not vulgar).`
      : `Write a funny, light-hearted roast in English (2-3 lines, creative, not vulgar).`;
    const aiRoast = await askAI(prompt, { senderId: senderId || 'roast', senderName: 'Friend' });
    if (aiRoast && aiRoast.length > 10 && !aiRoast.includes('demo mode')) {
      return `🔥 *Roast${targetName ? ` for ${targetName}` : ''}:*\n\n${aiRoast}`;
    }
  } catch (e) {}
  // Fallback to hardcoded list
  const roast = DESI_ROASTS[Math.floor(Math.random() * DESI_ROASTS.length)];
  if (targetName) {
    return `🔥 *Roast for @${targetName.replace('@', '')}:*\n\n${roast}`;
  }
  return `🔥 *Meme Roast:*\n\n${roast}`;
}

/**
 * Get Random Joke (AI-powered for unlimited variety)
 */
export async function getMemeJoke(senderId = null) {
  // Try AI for a fresh joke
  try {
    const { askAI } = await import('./ai.js');
    const aiJoke = await askAI('Tell a short, funny, clean joke in English (3-4 lines, punchy).', { senderId: senderId || 'joke', senderName: 'Friend' });
    if (aiJoke && aiJoke.length > 10 && !aiJoke.includes('demo mode')) {
      return `🤣 *Funny Joke:*\n\n${aiJoke}`;
    }
  } catch (e) {}
  // Fallback to hardcoded list
  const joke = FUNNY_CHUTKULAY[Math.floor(Math.random() * FUNNY_CHUTKULAY.length)];
  return `🤣 *Meme Joke:*\n\n${joke}`;
}
