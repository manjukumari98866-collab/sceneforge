export const VIDEO_DURATIONS = new Set([10, 30, 60, 120, 300]);

export function parseVideoDuration(value) {
  const aliases = new Map([['10s', 10], ['30s', 30], ['1m', 60], ['2m', 120], ['5m', 300]]);
  if (typeof value === 'string' && aliases.has(value.trim().toLowerCase())) return aliases.get(value.trim().toLowerCase());
  const durationSec = Number(value);
  return VIDEO_DURATIONS.has(durationSec) ? durationSec : null;
}

export function getSceneCount(durationSec) {
  const sceneCounts = new Map([[10, 4], [30, 6], [60, 10], [120, 15], [300, 20]]);
  return sceneCounts.get(Number(durationSec)) || 4;
}

export function normalizeSceneBlueprint(result, durationSec) {
  if (!result || typeof result.character !== 'string' || !result.character.trim() || !Array.isArray(result.scenes)) return null;
  const sceneCount = getSceneCount(durationSec);
  if (result.scenes.length !== sceneCount) return null;

  const defaultDuration = durationSec / sceneCount;
  const scenes = result.scenes.map((scene, index) => {
    const narration = typeof scene?.narration === 'string' ? scene.narration.trim() : '';
    const background = typeof scene?.background === 'string' ? scene.background.trim() : '';
    const motion = ['zoom-in', 'zoom-out', 'pan-left', 'pan-right'].includes(scene?.motion) ? scene.motion : 'zoom-in';
    const sceneDuration = Number(scene?.durationSec);
    if (!narration || !background) return null;
    return {
      scene_number: index + 1,
      narration,
      character: result.character.trim(),
      background,
      visualTag: typeof scene?.visualTag === 'string' && scene.visualTag.trim()
        ? scene.visualTag.trim()
        : background,
      image_prompt: `${result.character.trim()}. ${background}`,
      motion,
      durationSec: Number.isFinite(sceneDuration) && sceneDuration > 0
        ? Math.max(0.1, Math.min(sceneDuration, durationSec))
        : defaultDuration
    };
  });
  if (scenes.some(scene => !scene)) return null;

  const total = scenes.reduce((sum, scene) => sum + scene.durationSec, 0);
  const scale = durationSec / total;
  scenes.forEach(scene => { scene.durationSec *= scale; });
  return { character: result.character.trim(), scenes };
}

export function createLocalFallbackScenes(prompt, durationSec) {
  const clean = prompt.replace(/\s+/g, ' ').trim();
  const safePrompt = clean.length > 500 ? clean.slice(0, 500) : clean;
  const language = /[\u0900-\u097F]/u.test(clean)
    ? 'hindi'
    : /\b(?:ek|aur|hai|hain|tha|thi|the|kahani|ladka|ladki|dost|sapna)\b/i.test(clean)
      ? 'hinglish'
      : 'english';
  const beatsByLanguage = {
    english: [
      ['beginning', `The story begins with: ${safePrompt}`],
      ['first step', 'Our hero takes the first step toward a goal and discovers a reason to keep going.'],
      ['new hope', 'An unexpected opportunity brings fresh hope and a promising path forward.'],
      ['first challenge', 'When the first challenge appears, the hero pauses, thinks, and finds a way through.'],
      ['lesson', 'Each attempt teaches a useful lesson and helps the hero improve the plan.'],
      ['companion', 'A helpful companion joins the journey, and together they make steady progress.'],
      ['turning point', 'A sudden twist tests their resolve, but they choose courage over giving up.'],
      ['final challenge', 'The biggest challenge calls for everything they have learned along the way.'],
      ['courage', 'One last brave effort brings a solution within reach.'],
      ['ending', 'At last, the goal is reached, and the journey leaves the hero wiser and stronger.']
    ],
    hindi: [
      ['शुरुआत', `आज की कहानी है: ${safePrompt}`],
      ['पहला कदम', 'हमारा नायक अपने लक्ष्य की ओर पहला कदम बढ़ाता है और आगे बढ़ने की वजह पाता है।'],
      ['नई उम्मीद', 'एक अनपेक्षित मौका नई उम्मीद जगाता है और आगे का रास्ता दिखाता है।'],
      ['पहली मुश्किल', 'पहली मुश्किल आने पर नायक रुककर सोचता है और उससे निकलने का रास्ता खोजता है।'],
      ['सीख', 'हर कोशिश से उसे नई सीख मिलती है और उसकी योजना बेहतर होती जाती है।'],
      ['साथी', 'एक मददगार साथी सफर में जुड़ता है और दोनों मिलकर आगे बढ़ते हैं।'],
      ['नया मोड़', 'अचानक आया मोड़ उनके हौसले की परीक्षा लेता है, लेकिन वे हार नहीं मानते।'],
      ['आखिरी चुनौती', 'सबसे बड़ी चुनौती के लिए उन्हें सफर में मिली हर सीख काम आती है।'],
      ['हिम्मत', 'एक आखिरी बहादुर कोशिश से समाधान उनके करीब आ जाता है।'],
      ['अंजाम', 'आखिरकार वे अपना लक्ष्य पा लेते हैं और पहले से ज्यादा समझदार और मजबूत बन जाते हैं।']
    ],
    hinglish: [
      ['shuruaat', `Aaj ki kahani hai: ${safePrompt}`],
      ['pehla kadam', 'Hamara hero apne goal ki taraf pehla kadam uthata hai aur aage badhne ki wajah paata hai.'],
      ['nayi umeed', 'Ek unexpected mauka nayi umeed jagata hai aur aage ka raasta dikhata hai.'],
      ['pehli mushkil', 'Pehli mushkil aane par hero rukkar sochta hai aur usse nikalne ka tareeka dhoondhta hai.'],
      ['seekh', 'Har koshish se ek nayi seekh milti hai aur plan behtar hota jaata hai.'],
      ['saathi', 'Ek helpful dost safar mein judta hai aur dono saath milkar aage badhte hain.'],
      ['bada mod', 'Achanak aaya twist unke hausle ko test karta hai, lekin woh haar nahi maante.'],
      ['aakhri chunauti', 'Sabse badi challenge ke liye safar ki har seekh kaam aati hai.'],
      ['himmat', 'Ek aakhri brave koshish se solution unke kareeb aa jaata hai.'],
      ['anjaam', 'Aakhirkar woh apna goal paa lete hain aur pehle se zyada samajhdaar aur strong ban jaate hain.']
    ]
  };
  const beats = beatsByLanguage[language];
  const character = 'A consistent cinematic story character, same face, age, outfit and appearance in every scene.';
  const sceneCount = getSceneCount(durationSec);
  const scenes = Array.from({ length: sceneCount }, (_, index) => {
    const cycle = Math.floor(index / beats.length);
    const [beat, baseNarration] = beats[index % beats.length];
    const nextChapter = language === 'english'
      ? 'In the next chapter'
      : language === 'hindi' ? 'अगले अध्याय में' : 'Safar ke agle daur mein';
    const narration = cycle ? `${nextChapter}, ${baseNarration.charAt(0).toLowerCase()}${baseNarration.slice(1)}` : baseNarration;
    const visual = ['opening establishing shot', 'medium shot showing the journey', 'hopeful discovery in the landscape', 'dramatic emotional close-up', 'beautiful resolved ending at sunset'][index % 5];
    const background = `${safePrompt}, ${visual}, cinematic composition, realistic details`;
    return {
      scene_number: index + 1,
      character,
      narration: `${beat}: ${narration}`,
      background,
      visualTag: `${beat} ${safePrompt}`,
      image_prompt: `${character} ${background}`,
      motion: ['zoom-in', 'pan-right', 'zoom-out', 'pan-left'][index % 4],
      durationSec: durationSec / sceneCount
    };
  });
  return { character, scenes };
}