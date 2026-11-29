import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {applyMotionContinuity, applyVisualIdentityLock, collectPromptChanges, fitOutlineIdeas, hasSupportedAsmrCue, lockRequestedEnding, narrationWordBand, reconcileSceneStateBefore, shortenNarration, firstClause, repairSceneState} from './story-draft-utils.mjs';

test('the requested ending survives a matching subject and an incomplete generated payoff', () => {
  const unlock = 'The robot turns the brass key in the greenhouse latch.';
  const ending = 'The robot opens the greenhouse door and steps inside.';
  const shot = {
    motionPrompt: `${unlock} Visible end state: The latch is now unlocked. Keep the robot visible.`,
    sceneState: { before: 'The robot holds the brass key.', action: unlock, after: 'The latch is now unlocked.' },
  };
  lockRequestedEnding(shot, ending);
  assert.ok(shot.motionPrompt.startsWith(`Final physical moment: ${ending}`));
  assert.ok(shot.motionPrompt.includes(unlock));
  assert.doesNotMatch(shot.motionPrompt, /Visible end state: The latch is now unlocked/);
  assert.equal(shot.sceneState.before, 'The robot holds the brass key.');
  assert.equal(shot.sceneState.after, ending);
  assert.equal(shot.sceneState.action, `${unlock} ${ending}`);
  const once = structuredClone(shot);
  lockRequestedEnding(shot, ending);
  assert.deepEqual(shot, once);
});

test('extra Gemma outline ideas are capped without another model call', () => {
  const original={ideas:Array.from({length:7},(_,i)=>({title:`Idea ${i+1}`,angle:'filmable'})),title:'Chicken'};
  const fitted=fitOutlineIdeas(original);
  assert.equal(fitted.ideas.length,5);
  assert.equal(fitted.ideas[4].title,'Idea 5');
  assert.equal(original.ideas.length,7);
});

test('five-second narration accepts a sound-led pause but limits crowding', () => {
  assert.deepEqual(narrationWordBand(5),{min:4,max:12});
});

test('ASMR sound planning requires a cue supported by the local Foley renderer', () => {
  assert.equal(hasSupportedAsmrCue('Oven door closing, quiet rumble'),false);
  assert.equal(hasSupportedAsmrCue('Soft oven-rack scrape and door clink'),true);
  assert.equal(hasSupportedAsmrCue('A ball bounce on the grass'),true);
  assert.equal(hasSupportedAsmrCue('Soft room tone'),true);
});

test('scene-state handoff copies the prior end state without changing the new action', () => {
  const state={before:'pizza inside oven',action:'a hand pulls the pizza out',after:'pizza rests on board'};
  assert.equal(reconcileSceneStateBefore(state,'pizza inside oven.'),false);
  assert.equal(reconcileSceneStateBefore(state,'pizza is inside oven with door closed'),true);
  assert.deepEqual(state,{
    before:'pizza is inside oven with door closed',
    action:'a hand pulls the pizza out',
    after:'pizza rests on board',
  });
});

test('every scene prompt carries the same detailed visual identity and retains its action', () => {
  const identity = 'short dark-brown fringe, round cheeks, blue onesie, and a red-yellow-green ball';
  const first = applyVisualIdentityLock('The baby giggles while holding the ball.', 'the same baby and ball', identity);
  const second = applyVisualIdentityLock('The baby rolls the ball toward the grass.', 'the same baby and ball', identity);

  for (const prompt of [first, second]) {
    assert.ok(prompt.includes(identity));
    assert.ok(prompt.includes('Recurring subjects keep this exact design in every shot'));
    assert.ok(prompt.length <= 1000);
  }
  assert.ok(first.includes('The baby giggles while holding the ball.'));
  assert.ok(second.includes('The baby rolls the ball toward the grass.'));
});

test('preflight prompt changes retain exact before and after text for the selected shots', () => {
  const before = [
    { imagePrompt: 'Dough waits.', motionPrompt: 'A baker spreads sauce.' },
    { imagePrompt: 'Pizza waits.', motionPrompt: 'The baker slides it in.' },
  ];
  const after = [
    { imagePrompt: 'Dough waits.', motionPrompt: 'A baker spreads sauce.' },
    { imagePrompt: 'Pizza waits.', motionPrompt: 'The baker slides it in, showing the requested handoff.' },
  ];

  assert.deepEqual(collectPromptChanges(before, after, [2], 'preserved requested action'), [{
    shot: 2,
    reason: 'preserved requested action',
    changes: [{
      field: 'motionPrompt',
      before: 'The baker slides it in.',
      after: 'The baker slides it in, showing the requested handoff.',
    }],
  }]);
});

test('shortened narration never ends on a dangling word and stays in the band', () => {
  const out = shortenNarration('One journey leads toward The cape flutters in the wind as the superhero stands tall on the rooftop', 5);
  const words = out.replace(/[.]$/, '').split(/\s+/);
  const { min, max } = narrationWordBand(5);
  assert.ok(words.length >= min && words.length <= max, out);
  assert.doesNotMatch(out, /\b(?:the|a|an|to|and|of|with|for|as|in|on|at|toward)\.?$/i);
});

test('firstClause cuts a long character description to a clean short subject', () => {
  assert.equal(firstClause('A cartoon superhero guardian, tall, muscular build, bright blue eyes', 6), 'A cartoon superhero guardian');
  assert.equal(firstClause('The brave little fox runs to the', 5), 'The brave little fox runs');
});

test('repairSceneState reuses the motion prompt when the action is static and fixes identical before/after', () => {
  const hasAction = text => /\b(?:lands|turns|lifts|swings)\b/i.test(text);
  const state = { before: 'Hero stands on the roof', action: 'Hero stands tall', after: 'Hero stands on the roof' };
  assert.equal(repairSceneState(state, 'The hero lands softly and turns toward the city. The cape swings.', hasAction), true);
  assert.match(state.action, /lands softly/);
  assert.notEqual(state.before, state.after);
});

test('repairSceneState leaves a valid state alone', () => {
  const hasAction = text => /\blifts\b/i.test(text);
  const state = { before: 'a', action: 'He lifts the lid', after: 'b' };
  assert.equal(repairSceneState(state, 'x', hasAction), false);
});

test('repeated identity from the failed boat plan preserves the action and ending within the prompt limit', () => {
  const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/planner-endings/repeated-identity.json', import.meta.url)));
  const shot = structuredClone(fixture.shot);
  const image = applyVisualIdentityLock(shot.imagePrompt, fixture.protagonist,
    fixture.visualBible, shot.sceneState.before);
  assert.ok(image.startsWith(shot.sceneState.before));
  assert.ok(image.length <= 1000);
  assert.equal((image.match(/Shared visual identity reference/g) || []).length, 1);
  shot.motionPrompt = applyMotionContinuity(shot.motionPrompt, shot.sceneState.action);
  lockRequestedEnding(shot, fixture.requestedEnding);
  assert.ok(shot.motionPrompt.includes('The small wooden toy boat settles against the smooth stone'));
  assert.ok(shot.motionPrompt.startsWith('Final physical moment: ' + fixture.requestedEnding));
  assert.ok(shot.motionPrompt.length <= 1000);
  // LTX i2v rule: motion prompts describe only changes, so no identity wrapper is added.
  assert.equal((shot.motionPrompt.match(/Shared visual identity reference/g) || []).length, 0);
});

test('motion continuity strips echoed identity wrappers and keeps the required action first', () => {
  const action = 'The fox drops the pinecone beside a lantern.';
  const echoed = applyVisualIdentityLock('The fox trots away.', 'A red fox', 'Orange coat and black paws.');
  const motion = applyMotionContinuity(echoed, action);
  assert.ok(motion.startsWith(action));
  assert.doesNotMatch(motion, /Shared visual identity|Preserve the same/);
});

test('identity lock wording is positive for FLUX.2 Klein', () => {
  const image = applyVisualIdentityLock('A burger on a board.', 'One burger', 'Dark slate, warm side light.');
  assert.doesNotMatch(image, /\bDo not\b/);
  const legacy = 'A burger. Shared visual identity reference for every scene: x. y. Do not redesign recurring subjects between shots unless the story explicitly changes them.';
  assert.equal((applyVisualIdentityLock(legacy, 'One burger', 'Dark slate.').match(/Shared visual identity/g) || []).length, 1);
});

test('identity wrapping is idempotent even when a model echoes it or truncates its tail', () => {
  const action = 'The fox drops the pinecone beside a lantern.';
  const once = applyVisualIdentityLock(action, 'A red fox', 'Orange coat and black paws.');
  assert.equal(applyVisualIdentityLock(once, 'A red fox', 'Orange coat and black paws.'), once);
  const echoed = once + ' ' + once;
  const fixed = applyVisualIdentityLock(echoed, 'A red fox', 'Orange coat and black paws.', action);
  assert.equal((fixed.match(/Shared visual identity reference/g) || []).length, 1);
  assert.ok(fixed.startsWith(action));
  const truncated = 'Shared visual identity reference for every scene: A red fox. Orange coat';
  assert.ok(applyVisualIdentityLock(truncated, 'A red fox', 'Orange coat and black paws.', action).startsWith(action));
  assert.throws(() => applyVisualIdentityLock(truncated, 'A red fox', 'Orange coat'), /no visual content/);
});

test('repair validates the changed state after reconciling the previous shot', () => {
  const previous = 'An undusted truffle rests on the board.';
  const state = { before: 'The baker holds the truffle.', action: 'The baker dusts the truffle with cocoa.', after: previous };
  assert.equal(repairSceneState(state, '', (text) => /dusts/.test(text), previous), true);
  assert.equal(state.before, previous);
  assert.notEqual(state.after, state.before);
  assert.match(state.after, /dusts the truffle with cocoa/);
});

test('motion continuity does not prepend an action the model already paraphrased (lion draft, 2026-11-29)', () => {
  const action = 'The lion leaps, its front paws extend forward, while its back legs propel it outwards.';
  const motion = 'As the lion leaps, its front paws extend forward while its back legs propel it outwards. The camera pushes in.';
  assert.equal(applyMotionContinuity(motion, action), motion);
  assert.ok(applyMotionContinuity('The camera pushes in.', action).startsWith(action));
});
