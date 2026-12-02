export interface WordInsightResult {
  word: string;
  normalized: string;
  partOfSpeech: string;
  definition: string;
  contextSentence?: string;
  source: 'glossary' | 'contextual';
}

interface GlossaryEntry {
  pos: string;
  def: string;
}

const CURATED_GLOSSARY: Record<string, GlossaryEntry> = {
  abstract: { pos: 'adj.', def: 'Existing in thought or as an idea rather than a concrete physical thing.' },
  abundant: { pos: 'adj.', def: 'Existing or available in large quantities; plentiful.' },
  accumulate: { pos: 'verb', def: 'Gather together or acquire an increasing number or quantity over time.' },
  accurate: { pos: 'adj.', def: 'Correct in all details; faithful to the evidence or facts.' },
  acquire: { pos: 'verb', def: 'Learn, develop, or gain through steady effort or experience.' },
  adapt: { pos: 'verb', def: 'Adjust to new conditions or a different purpose.' },
  adequate: { pos: 'adj.', def: 'Satisfactory or acceptable in quality or quantity.' },
  adversity: { pos: 'noun', def: 'Difficulties or misfortune that test resilience.' },
  aesthetic: { pos: 'adj.', def: 'Concerned with beauty, artistic form, or sensory appreciation.' },
  affluent: { pos: 'adj.', def: 'Having an abundance of wealth or material resources.' },
  allegory: { pos: 'noun', def: 'A story or image that reveals a deeper moral, political, or philosophical meaning.' },
  allocate: { pos: 'verb', def: 'Distribute resources or attention for a particular purpose.' },
  ambiguous: { pos: 'adj.', def: 'Open to more than one interpretation; not having one obvious meaning.' },
  ambivalent: { pos: 'adj.', def: 'Having mixed feelings or contradictory ideas about someone or something.' },
  analogy: { pos: 'noun', def: 'A comparison between two things to clarify or explain an unfamiliar idea.' },
  analyze: { pos: 'verb', def: 'Examine methodically by separating a subject into its constituent parts.' },
  anchor: { pos: 'verb', def: 'Fix firmly in memory or ground an argument in solid evidence.' },
  anecdote: { pos: 'noun', def: 'A short, revealing story about a real person or incident.' },
  anomaly: { pos: 'noun', def: 'Something that deviates from what is standard, normal, or expected.' },
  anticipate: { pos: 'verb', def: 'Regard as probable; expect or prepare for ahead of time.' },
  antithesis: { pos: 'noun', def: 'A person or idea that is the direct opposite of another.' },
  apathy: { pos: 'noun', def: 'Lack of interest, enthusiasm, or emotional concern.' },
  arbitrary: { pos: 'adj.', def: 'Based on random choice or personal whim rather than reason or system.' },
  archetype: { pos: 'noun', def: 'A recurring, foundational pattern or model of a character or idea.' },
  articulate: { pos: 'verb', def: 'Express an idea or feeling clearly and coherently.' },
  aspiration: { pos: 'noun', def: 'A strong hope or ambition to achieve something meaningful.' },
  assert: { pos: 'verb', def: 'State a fact or belief confidently and forcefully.' },
  assess: { pos: 'verb', def: 'Evaluate or estimate the nature, ability, or quality of something.' },
  assimilate: { pos: 'verb', def: 'Take in and fully understand new information or ideas.' },
  assumption: { pos: 'noun', def: 'A belief accepted as true without explicit proof.' },
  attention: { pos: 'noun', def: 'Notice taken of something; focused mental concentration.' },
  attribute: { pos: 'verb', def: 'Regard something as being caused by a particular factor.' },
  authentic: { pos: 'adj.', def: 'Genuine, trustworthy, and true to its stated nature.' },
  autonomous: { pos: 'adj.', def: 'Acting independently and self-governing.' },
  axiom: { pos: 'noun', def: 'A statement or proposition accepted as self-evidently true.' },
  bias: { pos: 'noun', def: 'A systematic inclination toward or against a perspective, often unfairly.' },
  brevity: { pos: 'noun', def: 'Concise and exact use of words in writing or speech.' },
  cadence: { pos: 'noun', def: 'A rhythmic sequence or flow of sounds, words, or events.' },
  candid: { pos: 'adj.', def: 'Truthful and straightforward; frank.' },
  capacity: { pos: 'noun', def: 'The maximum amount that something can contain, absorb, or produce.' },
  catalyst: { pos: 'noun', def: 'An event or agent that precipitates rapid change or action.' },
  chronicle: { pos: 'noun', def: 'A factual written account of important events in order of time.' },
  clarity: { pos: 'noun', def: 'The quality of being coherent, intelligible, and easy to perceive.' },
  cognitive: { pos: 'adj.', def: 'Relating to conscious mental processes such as thinking, memory, and reasoning.' },
  coherent: { pos: 'adj.', def: 'Logical, consistent, and forming a unified whole.' },
  collaborate: { pos: 'verb', def: 'Work jointly on an activity or shared intellectual project.' },
  compelling: { pos: 'adj.', def: 'Evoking strong interest, attention, or conviction.' },
  compensate: { pos: 'verb', def: 'Make up for a weakness, loss, or imbalance.' },
  complex: { pos: 'adj.', def: 'Consisting of many different and connected parts; intricate.' },
  compound: { pos: 'verb', def: 'Multiply or intensify in effect over successive steps.' },
  comprehension: { pos: 'noun', def: 'The ability to grasp the meaning and implications of what you read.' },
  conceive: { pos: 'verb', def: 'Form or devise a plan, concept, or mental picture.' },
  concise: { pos: 'adj.', def: 'Giving a lot of information clearly in a few words.' },
  conclude: { pos: 'verb', def: 'Arrive at a judgment or opinion by reasoning.' },
  concrete: { pos: 'adj.', def: 'Specific, tangible, and grounded in observable reality.' },
  concurrent: { pos: 'adj.', def: 'Existing, happening, or done at the same time.' },
  conjecture: { pos: 'noun', def: 'An opinion or conclusion formed on incomplete information.' },
  conscience: { pos: 'noun', def: 'An inner sense of what is right or wrong in one’s conduct.' },
  consensus: { pos: 'noun', def: 'General agreement among a group of people.' },
  consequence: { pos: 'noun', def: 'A result or effect of an action or condition.' },
  consistent: { pos: 'adj.', def: 'Acting or done in the same reliable way over time.' },
  consolidate: { pos: 'verb', def: 'Combine separate elements into a single stronger or more coherent whole.' },
  constitute: { pos: 'verb', def: 'Be a part of a whole; establish or form.' },
  contemplate: { pos: 'verb', def: 'Look thoughtfully for a long time; reflect deeply.' },
  contemporary: { pos: 'adj.', def: 'Belonging to or occurring in the present; living at the same time.' },
  context: { pos: 'noun', def: 'The surrounding circumstances or passage that clarify the meaning of a statement.' },
  contradict: { pos: 'verb', def: 'Assert the opposite of a statement; conflict with earlier evidence.' },
  contrast: { pos: 'noun', def: 'The state of being strikingly different from something else when compared.' },
  converge: { pos: 'verb', def: 'Come together from different directions toward a shared point.' },
  convey: { pos: 'verb', def: 'Communicate or make an idea or feeling known.' },
  conviction: { pos: 'noun', def: 'A firmly held belief or opinion.' },
  correlate: { pos: 'verb', def: 'Have a mutual relationship or connection between two phenomena.' },
  credible: { pos: 'adj.', def: 'Able to be believed; convincing and trustworthy.' },
  criterion: { pos: 'noun', def: 'A principle or standard by which something may be judged.' },
  critical: { pos: 'adj.', def: 'Expressing careful analytical judgment or representing a turning point.' },
  crucial: { pos: 'adj.', def: 'Decisive or critical, especially in determining success or failure.' },
  cultivate: { pos: 'verb', def: 'Try to acquire or develop a quality, habit, or skill.' },
  curiosity: { pos: 'noun', def: 'A strong desire to know or learn something.' },
  deduce: { pos: 'verb', def: 'Arrive at a fact or conclusion by reasoning from general principles.' },
  deficit: { pos: 'noun', def: 'The amount by which something falls short of what is needed.' },
  deliberate: { pos: 'adj.', def: 'Done consciously and intentionally; unhurried and careful.' },
  demonstrate: { pos: 'verb', def: 'Clearly show the existence or truth of something by proof or example.' },
  dense: { pos: 'adj.', def: 'Closely compacted in substance or packed with complex ideas.' },
  derive: { pos: 'verb', def: 'Obtain something from a specified source or logical premise.' },
  deteriorate: { pos: 'verb', def: 'Become progressively worse in quality or strength.' },
  determine: { pos: 'verb', def: 'Cause something to occur in a particular way; ascertain by evidence.' },
  deviate: { pos: 'verb', def: 'Depart from an established course or norm.' },
  dichotomy: { pos: 'noun', def: 'A division or contrast between two things represented as completely different.' },
  diffuse: { pos: 'verb', def: 'Spread or cause to spread over a wide area.' },
  dilemma: { pos: 'noun', def: 'A situation requiring a difficult choice between two undesirable alternatives.' },
  diligent: { pos: 'adj.', def: 'Showing care and conscientiousness in one’s work or study.' },
  diminish: { pos: 'verb', def: 'Make or become less in size, importance, or intensity.' },
  discern: { pos: 'verb', def: 'Perceive, recognize, or distinguish clearly.' },
  discourse: { pos: 'noun', def: 'Written or spoken communication or formal debate on a topic.' },
  disparity: { pos: 'noun', def: 'A great difference or inequality.' },
  distill: { pos: 'verb', def: 'Extract the essential meaning or most important aspects of something.' },
  distinct: { pos: 'adj.', def: 'Recognizably different in nature from something else.' },
  distort: { pos: 'verb', def: 'Pull or twist out of shape; give a misleading account of.' },
  diverse: { pos: 'adj.', def: 'Showing a great deal of variety; very different.' },
  domain: { pos: 'noun', def: 'A specified sphere of activity, inquiry, or knowledge.' },
  dominant: { pos: 'adj.', def: 'Most important, powerful, or influential.' },
  drift: { pos: 'verb', def: 'Move slowly and without clear direction or focus.' },
  dynamic: { pos: 'adj.', def: 'Characterized by constant change, activity, or progress.' },
  eloquent: { pos: 'adj.', def: 'Fluent, vivid, and persuasive in speaking or writing.' },
  emerge: { pos: 'verb', def: 'Move out of or away from something and become visible or prominent.' },
  empathy: { pos: 'noun', def: 'The ability to understand and share the feelings of another.' },
  empirical: { pos: 'adj.', def: 'Based on observation or experience rather than pure theory.' },
  encompass: { pos: 'verb', def: 'Surround, include, or cover comprehensively.' },
  endeavor: { pos: 'noun', def: 'An earnest attempt to achieve a goal.' },
  endure: { pos: 'verb', def: 'Suffer or persist patiently over time.' },
  enhance: { pos: 'verb', def: 'Intensify, increase, or further improve the quality or value of.' },
  ephemeral: { pos: 'adj.', def: 'Lasting for a very short time.' },
  equilibrium: { pos: 'noun', def: 'A state in which opposing forces or influences are balanced.' },
  equivalent: { pos: 'adj.', def: 'Equal in value, amount, function, or meaning.' },
  erratic: { pos: 'adj.', def: 'Not even or regular in pattern or movement; unpredictable.' },
  essence: { pos: 'noun', def: 'The intrinsic nature or indispensable quality of something.' },
  establish: { pos: 'verb', def: 'Set up on a firm or permanent basis; prove beyond doubt.' },
  ethos: { pos: 'noun', def: 'The characteristic spirit or guiding beliefs of a culture or community.' },
  evaluate: { pos: 'verb', def: 'Form an idea of the amount, number, or value of something; assess.' },
  evidence: { pos: 'noun', def: 'The available facts or information indicating whether a belief is true.' },
  evoke: { pos: 'verb', def: 'Bring or recall a feeling, memory, or image to the conscious mind.' },
  exacerbate: { pos: 'verb', def: 'Make a problem, bad situation, or negative feeling worse.' },
  explicit: { pos: 'adj.', def: 'Stated clearly and in detail, leaving no room for confusion.' },
  exploit: { pos: 'verb', def: 'Make full use of and derive benefit from a resource or situation.' },
  facilitate: { pos: 'verb', def: 'Make an action or process easier.' },
  fallacy: { pos: 'noun', def: 'A mistaken belief, especially one based on unsound reasoning.' },
  familiarity: { pos: 'noun', def: 'Close acquaintance with something that can create an illusion of mastery.' },
  feasible: { pos: 'adj.', def: 'Possible to do easily or conveniently.' },
  flourish: { pos: 'verb', def: 'Grow or develop in a healthy or vigorous way.' },
  fluctuate: { pos: 'verb', def: 'Rise and fall irregularly in number or amount.' },
  focus: { pos: 'noun', def: 'The center of interest or concentrated mental effort.' },
  formulate: { pos: 'verb', def: 'Create or devise methodically a strategy or clear statement.' },
  foundation: { pos: 'noun', def: 'An underlying basis or principle upon which something stands.' },
  framework: { pos: 'noun', def: 'A basic structure underlying a system, concept, or text.' },
  friction: { pos: 'noun', def: 'Conflict, resistance, or effort slowing down a process.' },
  fundamental: { pos: 'adj.', def: 'Forming a necessary base or core; of central importance.' },
  generate: { pos: 'verb', def: 'Cause something to arise or come about; produce.' },
  genuine: { pos: 'adj.', def: 'Truly what something is said to be; authentic.' },
  gravitate: { pos: 'verb', def: 'Move toward or be attracted to a person, place, or thing.' },
  habit: { pos: 'noun', def: 'A settled or regular tendency or practice, especially one hard to give up.' },
  hierarchy: { pos: 'noun', def: 'A system in which people or concepts are ranked according to status or authority.' },
  hypothesis: { pos: 'noun', def: 'A proposed explanation made as a starting point for further investigation.' },
  illuminate: { pos: 'verb', def: 'Light up or help clarify and explain a difficult subject.' },
  implicit: { pos: 'adj.', def: 'Implied though not plainly expressed.' },
  incentive: { pos: 'noun', def: 'A thing that motivates or encourages someone to do something.' },
  incorporate: { pos: 'verb', def: 'Take in or contain something as part of a whole.' },
  inevitable: { pos: 'adj.', def: 'Certain to happen; unavoidable.' },
  infer: { pos: 'verb', def: 'Deduce or conclude information from evidence and reasoning rather than explicit statements.' },
  inherent: { pos: 'adj.', def: 'Existing in something as a permanent, essential attribute.' },
  inhibit: { pos: 'verb', def: 'Hinder, restrain, or prevent an action or process.' },
  innovation: { pos: 'noun', def: 'A new method, idea, or product.' },
  insight: { pos: 'noun', def: 'A deep, accurate, and intuitive understanding of a person or thing.' },
  integrate: { pos: 'verb', def: 'Combine one thing with another so that they become a whole.' },
  integrity: { pos: 'noun', def: 'The quality of being honest and having strong moral or structural soundness.' },
  intense: { pos: 'adj.', def: 'Of extreme force, degree, or strength.' },
  interpret: { pos: 'verb', def: 'Explain the meaning of information, words, or actions.' },
  intrinsic: { pos: 'adj.', def: 'Belonging naturally; essential.' },
  intuitive: { pos: 'adj.', def: 'Using or based on what one feels to be true without conscious reasoning.' },
  irony: { pos: 'noun', def: 'A contrast between expectation and reality, or words conveying the opposite of literal meaning.' },
  isolate: { pos: 'verb', def: 'Cause a person, place, or factor to remain alone or apart from others.' },
  juxtapose: { pos: 'verb', def: 'Place or deal with close together for contrasting effect.' },
  latent: { pos: 'adj.', def: 'Existing but not yet developed or manifest; hidden.' },
  legacy: { pos: 'noun', def: 'Something left or handed down by a predecessor.' },
  legitimate: { pos: 'adj.', def: 'Conforming to the law, rules, or valid reasoning.' },
  leverage: { pos: 'verb', def: 'Use something to maximum advantage.' },
  lucid: { pos: 'adj.', def: 'Expressed clearly; easy to understand.' },
  magnitude: { pos: 'noun', def: 'The great size or extent of something.' },
  manifest: { pos: 'adj.', def: 'Clear or obvious to the eye or mind.' },
  mechanism: { pos: 'noun', def: 'A system of parts working together in a machine or natural process.' },
  metaphor: { pos: 'noun', def: 'A figure of speech describing one thing in terms of another.' },
  methodical: { pos: 'adj.', def: 'Done according to a systematic or established procedure.' },
  mitigate: { pos: 'verb', def: 'Make less severe, serious, or painful.' },
  momentum: { pos: 'noun', def: 'The impetus and driving force gained by the development of a process.' },
  monologue: { pos: 'noun', def: 'A long speech by one speaker without back-and-forth dialogue.' },
  narrative: { pos: 'noun', def: 'A spoken or written account of connected events; a story.' },
  novelty: { pos: 'noun', def: 'The quality of being new, original, or unusual.' },
  nuance: { pos: 'noun', def: 'A subtle difference in or shade of meaning, expression, or sound.' },
  objective: { pos: 'adj.', def: 'Not influenced by personal feelings or opinions in considering facts.' },
  obscure: { pos: 'adj.', def: 'Not discovered or known about; uncertain or hard to understand.' },
  observe: { pos: 'verb', def: 'Notice or perceive something and register it as significant.' },
  paradigm: { pos: 'noun', def: 'A typical example, pattern, or worldview guiding how something is understood.' },
  paradox: { pos: 'noun', def: 'A seemingly absurd or self-contradictory statement that proves well founded.' },
  passive: { pos: 'adj.', def: 'Accepting or allowing what happens without active response or synthesis.' },
  pathway: { pos: 'noun', def: 'A course of action or neural route connecting ideas.' },
  perceive: { pos: 'verb', def: 'Become aware or conscious of something through the senses or mind.' },
  persevere: { pos: 'verb', def: 'Continue in a course of action even in the face of difficulty.' },
  perspective: { pos: 'noun', def: 'A particular attitude toward or way of regarding something.' },
  phenomenon: { pos: 'noun', def: 'A fact or situation observed to exist or happen, especially one whose cause is intriguing.' },
  plausible: { pos: 'adj.', def: 'Seeming reasonable or probable.' },
  pragmatic: { pos: 'adj.', def: 'Dealing with things sensibly and realistically in a practical way.' },
  precedent: { pos: 'noun', def: 'An earlier event or action regarded as an example or guide.' },
  precise: { pos: 'adj.', def: 'Marked by exactness and accuracy of expression or detail.' },
  premise: { pos: 'noun', def: 'A previous statement or proposition from which another is inferred.' },
  prevalent: { pos: 'adj.', def: 'Widespread in a particular area or at a particular time.' },
  profound: { pos: 'adj.', def: 'Very great or intense; showing deep insight or understanding.' },
  proposition: { pos: 'noun', def: 'A statement or assertion that expresses a judgment or opinion.' },
  protagonist: { pos: 'noun', def: 'The leading character or one of the major figures in a story.' },
  provoke: { pos: 'verb', def: 'Stimulate or give rise to a reaction or emotion.' },
  rational: { pos: 'adj.', def: 'Based on or in accordance with reason or logic.' },
  reciprocal: { pos: 'adj.', def: 'Given, felt, or done in return; mutual.' },
  reflect: { pos: 'verb', def: 'Think deeply or carefully about an idea or experience.' },
  reinforce: { pos: 'verb', def: 'Strengthen or support an idea, habit, or structure.' },
  relevant: { pos: 'adj.', def: 'Closely connected or appropriate to what is being done or considered.' },
  reluctant: { pos: 'adj.', def: 'Unwilling and hesitant; disinclined.' },
  resilience: { pos: 'noun', def: 'The capacity to recover quickly from difficulties.' },
  resonance: { pos: 'noun', def: 'The power to evoke enduring images, memories, or emotions.' },
  retain: { pos: 'verb', def: 'Continue to have or keep information firmly in memory.' },
  retrieval: { pos: 'noun', def: 'The act of actively recalling stored information from memory.' },
  rhetoric: { pos: 'noun', def: 'The art of effective or persuasive speaking or writing.' },
  rigorous: { pos: 'adj.', def: 'Extremely thorough, exhaustive, and accurate.' },
  salient: { pos: 'adj.', def: 'Most noticeable or important.' },
  scaffold: { pos: 'verb', def: 'Provide structured support that helps a learner master a harder concept.' },
  skepticism: { pos: 'noun', def: 'A questioning attitude toward claims not yet supported by evidence.' },
  scrutinize: { pos: 'verb', def: 'Examine or inspect closely and thoroughly.' },
  significant: { pos: 'adj.', def: 'Sufficiently great or important to be worthy of attention.' },
  simulate: { pos: 'verb', def: 'Imitate the appearance or character of a situation or system.' },
  simultaneous: { pos: 'adj.', def: 'Occurring, operating, or done at the same time.' },
  solitude: { pos: 'noun', def: 'The state or situation of being alone, often peacefully.' },
  speculate: { pos: 'verb', def: 'Form a theory or conjecture about a subject without firm evidence.' },
  spontaneous: { pos: 'adj.', def: 'Performed or occurring as a result of a sudden inner impulse.' },
  strategy: { pos: 'noun', def: 'A plan of action designed to achieve a long-term or overall aim.' },
  subtle: { pos: 'adj.', def: 'So delicate or precise as to be difficult to analyze or describe.' },
  succinct: { pos: 'adj.', def: 'Briefly and clearly expressed.' },
  sufficient: { pos: 'adj.', def: 'Enough; adequate for the purpose.' },
  summarize: { pos: 'verb', def: 'Give a brief statement of the main points of something.' },
  superficial: { pos: 'adj.', def: 'Existing or occurring at or on the surface; lacking depth.' },
  sustain: { pos: 'verb', def: 'Strengthen or support physically or mentally over time.' },
  symbolism: { pos: 'noun', def: 'The use of symbols to represent ideas or qualities.' },
  synthesis: { pos: 'noun', def: 'The combination of components or ideas to form a connected whole.' },
  tangible: { pos: 'adj.', def: 'Perceptible by touch; clear and definite.' },
  tenacious: { pos: 'adj.', def: 'Tending to keep a firm hold of something; persistent.' },
  thesis: { pos: 'noun', def: 'A statement or theory put forward as a premise to be maintained or proved.' },
  threshold: { pos: 'noun', def: 'The point of entering or beginning a new state or experience.' },
  trajectory: { pos: 'noun', def: 'The path followed by an object or developing trend.' },
  transform: { pos: 'verb', def: 'Make a thorough or dramatic change in form, appearance, or character.' },
  transient: { pos: 'adj.', def: 'Lasting only for a short time; impermanent.' },
  transparent: { pos: 'adj.', def: 'Easy to perceive or detect; open and honest.' },
  ubiquitous: { pos: 'adj.', def: 'Present, appearing, or found everywhere.' },
  underlying: { pos: 'adj.', def: 'Fundamental, implicit, or lying beneath the surface.' },
  validate: { pos: 'verb', def: 'Check or prove the validity or accuracy of something.' },
  variable: { pos: 'noun', def: 'An element, feature, or factor liable to vary or change.' },
  verisimilitude: { pos: 'noun', def: 'The appearance of being true or real.' },
  vivid: { pos: 'adj.', def: 'Producing powerful feelings or strong, clear images in the mind.' },
  volatile: { pos: 'adj.', def: 'Liable to change rapidly and unpredictably.' },
  willpower: { pos: 'noun', def: 'Control exerted to do something or restrain impulses.' },
};

function candidateStems(rawWord: string): string[] {
  const lower = rawWord.toLowerCase().replace(/[^a-z'-]/g, '');
  if (!lower) return [];
  const candidates = new Set<string>([lower]);

  if (lower.endsWith('ies') && lower.length > 4) {
    candidates.add(lower.slice(0, -3) + 'y');
  }
  if (lower.endsWith('ied') && lower.length > 4) {
    candidates.add(lower.slice(0, -3) + 'y');
  }
  if (lower.endsWith('es') && lower.length > 3) {
    candidates.add(lower.slice(0, -2));
  }
  if (lower.endsWith('s') && lower.length > 3) {
    candidates.add(lower.slice(0, -1));
  }
  if (lower.endsWith('ing') && lower.length > 5) {
    const base = lower.slice(0, -3);
    candidates.add(base);
    candidates.add(base + 'e');
  }
  if (lower.endsWith('ed') && lower.length > 4) {
    const base = lower.slice(0, -2);
    candidates.add(base);
    candidates.add(base + 'e');
  }
  if (lower.endsWith('ly') && lower.length > 4) {
    candidates.add(lower.slice(0, -2));
  }
  if (lower.endsWith('ness') && lower.length > 6) {
    candidates.add(lower.slice(0, -4));
  }
  if (lower.endsWith('ment') && lower.length > 6) {
    candidates.add(lower.slice(0, -4));
  }
  if (lower.endsWith('able') && lower.length > 6) {
    candidates.add(lower.slice(0, -4));
    candidates.add(lower.slice(0, -4) + 'e');
  }

  return Array.from(candidates);
}

export function extractContextSentence(passage: string, word: string): string | undefined {
  if (!passage || !word) return undefined;
  const cleanWord = word.replace(/[^a-zA-Z'-]/g, '');
  if (!cleanWord) return undefined;
  const sentences = passage
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map(s => s.trim())
    .filter(Boolean);
  const regex = new RegExp(`\\b${cleanWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i');
  const match = sentences.find(s => regex.test(s));
  return match || sentences[0];
}

export function lookupWordInsight(word: string, passage = ''): WordInsightResult {
  const cleaned = word.replace(/^[^a-zA-Z]+|[^a-zA-Z'-]+$/g, '');
  const displayWord = cleaned || word.trim();
  const stems = candidateStems(displayWord);
  const contextSentence = extractContextSentence(passage, displayWord);

  for (const stem of stems) {
    const entry = CURATED_GLOSSARY[stem];
    if (entry) {
      return {
        word: displayWord,
        normalized: stem,
        partOfSpeech: entry.pos,
        definition: entry.def,
        contextSentence,
        source: 'glossary',
      };
    }
  }

  return {
    word: displayWord,
    normalized: displayWord.toLowerCase(),
    partOfSpeech: 'in context',
    definition: contextSentence
      ? `Used here in context: "${contextSentence}". Ask Reading Coach for a deeper breakdown or nuance.`
      : 'Ask Reading Coach to unpack how this term functions in the passage.',
    contextSentence,
    source: 'contextual',
  };
}
