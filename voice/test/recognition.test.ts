// Dictation alone, without a page, on the stand-in engine and a stand-in clock: a silence the engine never reports ends
// it, words put that off; one dictation listens at a time; words not final when a failure comes go in once.

import assert from "node:assert/strict";
import { afterEach, beforeEach, it, mock } from "node:test";
import { Dictation, SILENCE_MS } from "../recognition.ts";
import { StandInRecognition } from "./stand-in-recognition.ts";

beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
afterEach(() => {
	mock.timers.reset();
	StandInRecognition.reset();
});

/** A dictation started in English, with the words it put in. */
function started() {
	const words: string[] = [];
	const dictation = new Dictation(StandInRecognition, { insert: (each) => words.push(each), changed: () => {} }, true);
	dictation.start("en-US");
	return { dictation, words };
}

it("stops after a silence the engine says nothing about", () => {
	const { dictation, words } = started();
	mock.timers.tick(SILENCE_MS - 1);
	StandInRecognition.last.hear([["one", false]]);
	mock.timers.tick(SILENCE_MS - 1);
	assert.equal(dictation.state.kind, "listening", "a word starts the wait again");
	mock.timers.tick(1);
	assert.deepEqual(dictation.state, { kind: "failed", problem: "silence", detail: "" });
	assert.deepEqual(StandInRecognition.last.calls, ["start", "abort"]);
	assert.deepEqual(words, ["one"], "what was heard is kept");
});

it("listens in one place at a time: a second start stops the first, and nothing restarts it", () => {
	const first = started();
	const recognition = StandInRecognition.last;
	const second = started();
	assert.deepEqual(recognition.calls, ["start", "stop"]);
	recognition.end();
	assert.equal(first.dictation.state.kind, "idle");
	assert.equal(second.dictation.state.kind, "listening");
	assert.equal(StandInRecognition.made.length, 2);
	second.dictation.dispose();
});

it("puts the words not final yet in once when the engine fails, its end coming or not", () => {
	const { dictation, words } = started();
	const recognition = StandInRecognition.last;
	recognition.hear([["one two", false]]);
	recognition.fail("network");
	recognition.end();
	assert.deepEqual(words, ["one two"]);
	assert.equal(dictation.state.kind, "failed");
	assert.equal(StandInRecognition.made.length, 1);
});

it("goes on after WebKit's aborted for no speech, which its end follows", () => {
	const { dictation } = started();
	StandInRecognition.last.fail("aborted");
	StandInRecognition.last.end();
	assert.equal(dictation.state.kind, "listening");
	assert.equal(StandInRecognition.made.length, 2);
	dictation.dispose();
});

it("says a start the engine throws at as a failure", () => {
	class Refusing extends StandInRecognition {
		override start(): void {
			throw new Error("not now");
		}
	}
	const dictation = new Dictation(Refusing, { insert: () => {}, changed: () => {} }, true);
	dictation.start("");
	assert.deepEqual(dictation.state, { kind: "failed", problem: "failed", detail: "not now" });
});
