import { expect, test } from "vitest";
import { withoutEval } from "../src/without-eval.ts";

/** Stands for the browser's own, and refuses everything as the app's policy does. */
const refuses = function refuse() {
  throw new EvalError("not allowed");
} as unknown as FunctionConstructor;
const Safe = withoutEval(refuses);

const names = "humanName throwBindingError invoker fn runDestructors fromRetWire toClassParamWire".split(" ");
const toWire = (label: string) => (list: unknown[] | null, value: unknown) => {
  list?.push(label);
  return `${label}:${value}`;
};

// The texts are as Emscripten writes them.
test("a method that returns something and cleans up a list", () => {
  const body = `return function (arg0,arg1) {
var destructors = [];
var thisWired = toClassParamWire(destructors, this);
var arg0Wired = toArg0Wire(destructors, arg0);
var arg1Wired = toArg1Wire(destructors, arg1);
var rv = invoker(fn,thisWired,arg0Wired,arg1Wired);
runDestructors(destructors);
var ret = fromRetWire(rv);
return ret;
}
`;
  const freed: unknown[] = [];
  const given = [
    "name",
    null,
    (...all: unknown[]) => all.join(" "),
    "fn",
    (list: unknown[]) => freed.push(...list),
    (answer: string) => `<${answer}>`,
    toWire("this"),
    toWire("a"),
    toWire("b"),
  ];
  const all = [...names, "toArg0Wire", "toArg1Wire"];
  // Minifiers leave out `new`, so both ways count.
  for (const made of [new Safe(all as never, body), Safe(all as never, body)]) {
    const method = (made as (...g: unknown[]) => (...a: unknown[]) => unknown)(...given);
    expect(method.call("me", 1, 2)).toBe("<fn this:me a:1 b:2>");
  }
  expect(freed).toEqual(["this", "a", "b", "this", "a", "b"]);
});

test("a function that returns nothing and frees one argument", () => {
  const body = `return function (arg0,arg1) {
var arg0Wired = toArg0Wire(null, arg0);
var arg1Wired = toArg1Wire(null, arg1);
invoker(fn,arg0Wired,arg1Wired);
arg1Wired_dtor(arg1Wired);
}
`;
  const seen: unknown[] = [];
  const made = new Safe([...names, "toArg0Wire", "toArg1Wire", "arg1Wired_dtor"] as never, body);
  const call = made(
    "n",
    null,
    (...all: unknown[]) => seen.push(all.join(" ")),
    "fn",
    null,
    null,
    null,
    toWire("a"),
    toWire("b"),
    (x: unknown) => seen.push(`free ${x}`),
  );
  expect(call(1, 2)).toBeUndefined();
  expect(seen).toEqual(["fn a:1 b:2", "free b:2"]);
});

test("calls out of the engine: a method, a constructor and a plain function", () => {
  const text = (call: string) =>
    `return function (handle, methodName, destructorsRef, args) {\nreturn emval_returnValue(toReturnWire, destructorsRef, ${call})\n}`;
  const list = "(argFromPtr0(args),argFromPtr1(args+8))";
  const run = (call: string, target: unknown) => {
    const all = ["toValue", "argFromPtr0", "argFromPtr1", "getStringOrSymbol", "toReturnWire", "emval_returnValue"];
    const made = new Safe(all as never, text(call + list));
    const read = (at: number) => at * 10;
    return made(
      () => target,
      read,
      read,
      () => "add",
      "wire",
      (_: unknown, __: unknown, answer: unknown) => answer,
    )(1, 2, 3, 4);
  };
  const adder = {
    base: 5,
    add(a: number, b: number) {
      return this.base + a + b;
    },
  };
  expect(run("toValue(handle)[getStringOrSymbol(methodName)]", adder)).toBe(5 + 40 + 120);
  expect(run("toValue(handle)", (a: number, b: number) => a - b)).toBe(-80);
  class Pair {
    readonly both: number[];
    constructor(...both: number[]) {
      this.both = both;
    }
  }
  expect((run("new (toValue(handle))", Pair) as Pair).both).toEqual([40, 120]);
});

test("any other text goes to the browser, which refuses it", () => {
  const lines = [
    "return 1",
    "return function () {\nfetch('https://example.com');\n}",
    "return function (arg0) {\ninvoker(fn,evil());\n}",
  ];
  for (const body of lines) {
    expect(() => new Safe(names as never, body)).toThrow("not allowed");
    expect(() => Safe(names as never, body)).toThrow("not allowed");
  }
});
