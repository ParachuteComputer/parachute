# Languages that really teach (T-532)

**In one line:** Languages becomes a daily Spanish coach: the sound first, an AI picture on every word, a schedule
that learns how you forget, and a Today that says what to study and why.

**Open question for the owner:** which Spanish should it speak? **Default: Latin American** (Kokoro's Dora voice with Latin American
sounds), the Spanish of most speakers (see More). Open the pronunciation trial and say "Spain" or name
another voice if one sounds better.

| Slice | What you get | Made by |
|---|---|---|
| 1. The word first (done, #248) | the word on every card, or one peek away | the applet |
| 2. Sound on every word | a native-accent recording saved with each word, offline; listen, repeat, record (the applet's half done, T-541) | a speech job on this box |
| 3. A picture on every word | an AI picture from the word's picture idea | a picture job on this box |
| 4. A schedule that learns you (done, T-541) | FSRS in place of SM-2; Today ranks what is slipping; weekly progress | the applet |
| 5. Ear and sentences | minimal pairs (r/rr, vowels); cloze sentences from the learner's words | the applet, with AI |

## What changed

Cards no longer show only a picture idea. With no picture, picture → word shows the word itself; where the word is the
test, it is one tap away (Peek), and the review notes the peek ([before and after](languages/)). A pronunciation trial
plays the learner's 20 Spanish words and 4 sentences in every local voice; it found the speech service's fast voice reads
Spanish with English sounds today. The rest is four more pull requests.

### Slice 4 and the applet's half of slice 2 (T-541)

[Before and after](languages/) (`coach-before-*`, `coach-after-*`).

- **FSRS-6 in place of SM-2.** Ported from `ts-fsrs` 6.0.1 (MIT) into the applet's pure block, since an applet can
  import nothing; `src/languages/fsrs.test.ts` holds the port to the package's own output. Whole days, retention 90%.
  Again or Hard on a card being learned keeps it for today, a few cards on, in place of the package's minute steps.
  A card's fields carry its `stability` and `difficulty`; SM-2's `ease` goes at its next review.
- **Moving over.** A card SM-2 scheduled is replayed from its review lines, each in the local day it was written.
  Nothing is lost: the lines stay, and the next review adds one. A card whose fields don't account for every line (an
  older build answered it) is replayed too.
- **History in fields too (T-566).** A card's `reviews` field holds its review lines, oldest first, the same lines its
  body keeps, so Languages lists cards without their bodies, 500 a read (about 4 reads at 1,500 cards). A card reviewed
  before that has its lines copied from its body into `reviews` once, on the first open; answering a card reads its
  body first, so the body's lines and notes stay.
- **A peek counts as Again for the schedule, not as a lapse.** FSRS models whether the word was retrieved, and after a
  peek it wasn't. Hard would still grow the interval (3 days to about 8). The answer side then offers only Again, and
  the card comes back a few cards on; its line says `peeked`. Peeks on lines SM-2 wrote count the same way when a card
  moves over. On a card's first review there is nothing to recall yet, so a peek there counts as Hard: seen again
  today, without starting the card at the highest difficulty.
- **Bands** come from stability: shaky (being learned, or under 7 days), solid (to 21 days, Anki's "mature"), known.
  A word is its weakest begun card, and isn't known while one of its cards is still unseen.
- **Minutes** come from the review times: a minute for each minute with a review, the whole gap after a pause of
  two minutes or less, and one minute to start again after a longer one.
- **The word list** that ships is the top 1,000 Spanish lemmas of doozan/spanish_data's `frequency.csv`, built from
  hermitdave/FrequencyWords (OpenSubtitles), CC BY-SA 4.0. Its own edit is a `word-list` record, `Lists/Spanish`, so
  it syncs and an assistant can edit it too; the applet asks for `Lists/` for that. Function words (*de*, *que*) stay
  in, as frequency puts them.
- **Ear drill and shadowing** show in Today as coming: there is nothing to drill yet.
- **Listen and repeat**: ▶, ▶ slow (playback rate 0.7, pitch kept), Record; the learner's attempt plays beside the
  word and is kept on the word (`attempt`) only on Keep. It never replaces `sound`.

### Words from texts a learner practises (T-557)

Sanskrit is learned from prayers, not conversation: Library's **Learn this word** makes a word from a text, its cards
show the line it came from and play it, and new Sanskrit words come by how many of the learner's texts hold them.
[SACRED-TEXTS.md](SACRED-TEXTS.md).

## More

### What we keep from Fluent Forever, and what we change

Wyner's five principles (*Chapter 2 – Upload*) hold up, and the research below backs most of them.

- **Keep: recall, not review.** Each card asks for something before it shows it (*Principle 3: Don't Review. Recall*;
  *Principle 4: Wait, Wait! Don't Tell Me!*). That is why the word sits behind a peek on cards that test it, and why a
  peek is written down rather than hidden.
- **Keep: sound first.** Train the ear on the sounds that are hard to hear, using minimal pairs, before learning many
  words (*Chapter 3 – Sound Play*).
- **Keep: pictures in place of translations, and the commonest words first** (*Chapter 4 – Word Play*, the 625 words).
- **Change: no personal photos and no image searching.** The owner prefers AI pictures. The word's `cue` (picture idea)
  becomes the prompt, and a job draws it. "My memory" stays optional; it is never asked for and never written for the learner.
- **Change: no deck building by hand.** Wyner treats making cards as part of the learning (*DIY Deck Building*). Here
  AI does the drudgery (a gloss, grammar, a picture, a sound and example sentences) and the learner only corrects what is wrong.
- **Change: a modern scheduler.** FSRS in place of the SM-2 that Anki used for decades.
- **Add: listening and speaking**, which the book leaves to tutors: shadowing the learner's own sentences, read in a good voice.

### What research and the best apps show

- **Spacing and testing work.** Testing beats restudying at a delay (Roediger & Karpicke 2006,
  https://psychology.ecu.edu/wp-content/pv-uploads/sites/216/2019/03/Roediger-Karpicke-2006.pdf). The best gap grows
  with how long you need to remember (Cepeda et al. 2006, https://digitalcommons.usf.edu/psy_facpub/1771/).
- **FSRS over SM-2.**
  - Anki now offers FSRS as an alternative to its legacy SM-2 and says it needs fewer reviews for the same retention
    (https://docs.ankiweb.net/faqs/what-spaced-repetition-algorithm, https://docs.ankiweb.net/deck-options.html).
  - On about 10,000 collections, FSRS predicts recall better than SM-2 on 99.6% of them
    (https://expertium.github.io/Benchmark.html; data: https://github.com/open-spaced-repetition/srs-benchmark).
  - `ts-fsrs` is MIT-licensed TypeScript, so it can live in the applet's pure block
    (https://github.com/open-spaced-repetition/ts-fsrs).
  - A specific "20–30% fewer reviews" figure appears only in blogs, so it is not used here.
- **Frequency first.** In Spanish, the top 1,000 lemmas cover about 75–80% of written text and about 88% of speech
  (Davies, https://www.mark-davies.org/articles/davies_26.pdf). A free 50k list built from subtitles is
  https://github.com/hermitdave/FrequencyWords (CC-BY-SA data).
- **Comprehensible input.** We acquire language by understanding messages just beyond our level ("i + 1", Krashen,
  https://www.sdkrashen.com/content/books/principles_and_practice.pdf).
  - LingQ builds on it: import real texts, mark unknown words, review them later (https://www.lingq.com/en/).
  - Language Reactor adds dual subtitles and a popup dictionary to video
    (https://chromewebstore.google.com/detail/language-reactor/hoombieeljmmljlkjmnheibnpciblicm).
- **Sentences.** Clozemaster drills fill-in-the-blank sentences and tracks progress by word frequency
  (https://www.clozemaster.com/). The MorphMan Anki add-on shows only sentences with exactly one unknown word
  (https://github.com/kaegi/MorphMan).
- **Pronunciation.**
  - Training on many different voices is what carries over to new speakers (Lively, Logan & Pisoni 1993,
    https://pmc.ncbi.nlm.nih.gov/articles/PMC3509365).
  - Fluent Forever tests minimal pairs (https://blog.fluent-forever.com/?p=58362).
  - Speechling: listen to a voice actor, record yourself, and a coach corrects you (https://speechling.com/).
  - Pimsleur asks you to answer aloud before it gives the answer, at growing intervals
    (https://www.pimsleur.com/the-pimsleur-method).
- **Pictures help, modestly.** Pictures beat translations once learners' overconfidence is controlled for, but another
  study found no gain in accuracy (https://www.frontiersin.org/articles/10.3389/fcomm.2021.605009/full). They are worth
  making because AI makes them cheap. The Fluent Forever app now pairs pictures with AI pronunciation feedback
  (https://www.fluent-forever.com/app/).

### Tracking the journey, and choosing where to focus

- **What the learner knows, and how well.** FSRS gives each card a chance of recall today. A word's strength is the weakest of
  its cards. The Words list sorts by strength and shows four bands: new, shaky, solid, known.
- **What's slipping.** Cards whose chance of recall has dropped under 80%, cards answered Again twice in a week, and
  peeked reviews. The peek line from #248 is the first data for this.
- **Progress over weeks.** Each week shows words known, minutes spent (from review times) and the share of the top
  1,000 Spanish words covered. These are counted from the cards' review lines, so nothing new is stored.
- **What to study today, and why.** Today shows a short plan, each line with its reason:
  - reviews due (most at risk first);
  - up to N new words, taken in frequency order from a list the learner can edit, skipping words already begun;
  - one ear drill on the learner's weakest sound pair;
  - one shadowing sentence that uses this week's words.
  The learner can drop or swap any line.

### AI pictures on every word

- **How a picture gets made.** The applet leaves a `job` record (`kind: word-picture`, `of`: the word's path, `prompt`:
  the `cue`), the same pattern as Library's summarise-book job (LIBRARY-READING.md). A worker on this box takes the
  job, draws the picture, attaches it to the word, writes `picture` and the body's first line (`withPicture`), and
  marks the job done.
- **Which model.** No text-to-image model is installed on this box today. Checked: the Hugging Face cache (only Wan2.2
  video, with no weights), user services, local ports, and any ComfyUI install. The one working route on record is
  Grok Build's image tool on the subscription (about 5 minutes for 6 pictures).
  - **Recommendation:** install FLUX.1-schnell for the worker. It is Apache-2.0, needs 1–4 steps and is 12B
    parameters, which fits this box's unified GPU memory (https://huggingface.co/black-forest-labs/FLUX.1-schnell).
  - Fall back to Grok when the GPU is busy.
  - One house style, "warm painted illustration, one subject, no text", keeps the deck coherent. No text in the
    picture keeps it from giving away the word.
- An AI connection from the core is the other route. It suits a phone with no worker behind it, but a job keeps the
  model choice on the box, where it can change freely.

### Pronunciation in the app

- **Saved audio, not speech on demand.**
  - A `word-sound` job makes one MP3 per word, plus one per example sentence, in the chosen voice.
  - The worker attaches it as the word's `sound`, which the applet already plays and which already makes the
    Sound → word card.
  - It works offline on the phone, every review sounds the same, and the box speaks once per word.
  - On-demand speech would need the box reachable for every review.
- **Listen and repeat.** On the answer side: ▶ the word, ▶ slow, then Record. The learner's recording plays next to the model's.
  The learner is the judge, as Speechling's coaches are.
- **Scoring with Whisper: only as a hint.** Whisper favours likely words, so it hears near-homophones as the word
  that was meant (https://home.cltl.labs.vu.nl/static/data/theses/thesis_Furong_Zou_2024.pdf, and more generally
  https://arxiv.org/abs/2406.03235). "Whisper heard: *caminar*" is useful feedback; a score is not. Real phoneme
  scoring needs Goodness of Pronunciation models (https://arxiv.org/abs/2507.16838) or a service like Azure's
  (https://learn.microsoft.com/en-us/azure/ai-services/speech-service/how-to-pronunciation-assessment). Leave that
  for later.
- **Ear training.** Minimal pairs for the Spanish sounds English speakers miss: *pero/perro* (r/rr), *casa/caza*
  (only in Spain), and the five pure vowels. Each pair is played in two or more voices, since many voices carry over
  better.

### The pronunciation trial (11-29)

The learner's 20 Spanish words and 4 sentences that use them, in 7 voices: 168 clips. The page is published from this box
(`pronunciation-trial/index.html`). Each clip went back through a local Whisper (large-v3-turbo, set to Spanish) as a
clarity check. Whisper is forgiving, so treat this as a floor, not a verdict on accent. Accent comes from the phonemes
each voice was given: Spain *koɾaθon* against Latin American *koɾason*.

| Voice | Words heard exactly | Sentence words heard | Time to make a word (CPU or GPU, box under load) |
|---|---|---|---|
| Kokoro Dora, Spain or Latin American | 19/20 | 100% | 0.6 s, CPU |
| Kokoro Alex, Spain or Latin American | 18/20 | 100% | 0.7 s, CPU |
| Kokoro Santa, Latin American | 18/20 | 100% | 0.8 s, CPU |
| House voice (VoxCPM2, cloned from an English clip) | 12/20 | 96% | 1.7 s, GPU (2 min to load when cold) |
| uni-voice's fast voice today (Kokoro af_heart, English phonemes) | 15/20 | 84% | 1.2 s, CPU |

- Kokoro reads `rojo` on its own as nonsense in every voice ("Real good", "¡Jero chilep!"), yet reads it fine inside a
  sentence. A word with no article should be spoken in a short frame (*rojo, rojo*) or with a pause before it.
- The house voice drops or bends short articles (*el pan* → "El Pon", *el sol* → "Esso"). It suits sentences, not
  single words.
- A request to uni-voice for `voice: "house"` while the house voice is cold is answered by the fast English voice, and
  the reply says so only in its `X-Uni-Voice` header. A "200 MP3 for a Spanish sentence" proves nothing until that
  header reads `uni`. The service also has no `language` field, so it ignored the one sent on 11-29.
- Kokoro's Spanish voices have no quality grades on its voice list (https://huggingface.co/hexgrad/Kokoro-82M/raw/main/VOICES.md).
  VoxCPM2 lists Spanish among its 30 languages (https://github.com/OpenBMB/VoxCPM).
- Why Latin American is the default: Mexico alone has 130 million native Spanish speakers and Spain 47 million
  (Instituto Cervantes, *Spanish, a language to the world 2025*, table 1,
  https://observatoriodelespanol.cervantes.org/wp-content/uploads/2025/10/Spanish_a_language_to_the_world_2025.pdf).

### What the applet needs from the core (#parachute)

1. Jobs by kind: an applet leaves a `job` record and a worker takes `word-picture` and `word-sound` jobs, as Library's
   summarise-book needs. Built 11-29: `jobs.leave` / `jobs.watch` in the kit, `parachute jobs run` in core
   ([JOBS.md](JOBS.md)). Languages still needs `Jobs/Languages/` on its card and the `job` type in its pack.
2. A worker may attach a file to a record it was given and set `picture` or `sound` on it. Built 11-29: the runner's
   `files` output ([JOBS.md](JOBS.md)).
3. uni-voice: a voice and language per request (Kokoro `ef_dora`, `em_alex`, `em_santa`; `es` or `es-419`).
4. Speech-to-text in a set language for an applet's recording, returning the words heard (slice 2's "Whisper heard").
5. `vault.file` on a sound up to 1 MB (512 KB was tight for sentences; slice 5). Built 11-29.

### Build plan: one pull request each

1. **The word first.** Done: #248.
2. **Sound.** Core requests 1–3. The `word-sound` worker, then a ▶ and ▶ slow on every card, then listen, record
   and compare.
3. **Pictures.** Requests 1–2. The `word-picture` worker with FLUX.1-schnell, then the house style, then a Redraw
   button on the word.
4. **FSRS and Today's plan.** `ts-fsrs` in the pure block. Existing cards move over by replaying their review lines,
   with nothing lost. Today gets its reasons and the word bands; then a weekly progress line.
5. **Ear and sentences.** Minimal-pair drills, then AI example sentences for the learner's words, as cloze cards with their own
   sound.

**Subtract:** FSRS replaces SM-2 in the same applet (no second scheduler). The `word-sound` job replaces recording a
word's sound by hand as the main path; Record stays for the learner's own voice. Personal photos are no longer suggested anywhere.

### Sources consulted but not used for a claim

Thomson's 2018 HVPT review and Nation's 98%-coverage figures were blocked (403) when fetched, so neither is cited
above. "Fewer reviews with FSRS" rests on Anki's own docs, not on any blog's percentage.
