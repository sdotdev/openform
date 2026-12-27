/**
 * The CAD engine writes small functions as text and turns them into code. The
 * app's content policy forbids that, for good reason. Its texts come in two forms
 * only, so this makes the same functions without turning any text into code.
 *
 * The engine's own file stays as it was published (LGPL-2.1), and a person can
 * still put another build in its place. A form that is not known here goes to the
 * browser, which refuses it under the app's policy.
 */
type Any = (...all: unknown[]) => unknown;

/** Calls into the engine: check `this`, turn each argument, call, clean up, turn the answer. */
function invoker(names: string[], body: string): ((...given: unknown[]) => Any) | undefined {
  const [head = "", ...lines] = body.trim().split("\n");
  const count = /^return function \(((?:arg\d+(?:,arg\d+)*)?)\) \{$/.exec(head)?.[1]?.split(",").filter(Boolean).length;
  if (count === undefined) return undefined;
  const method = lines.some((l) => l.startsWith("var thisWired = toClassParamWire("));
  const list = lines.includes("var destructors = [];");
  const answers = lines.some((l) => l.startsWith("var rv = invoker("));
  const known =
    /^(?:var destructors = \[\];|var (?:thisWired|arg\d+Wired) = (?:toClassParamWire|toArg\d+Wire)\((?:destructors|null), (?:this|arg\d+)\);|(?:var rv = )?invoker\([\w,]*\);|runDestructors\(destructors\);|(?:thisWired|arg\d+Wired)_dtor\((?:thisWired|arg\d+Wired)\);|var ret = fromRetWire\(rv\);|return ret;|\})$/;
  if (!lines.every((l) => known.test(l))) return undefined;
  // Those that need it clean up after themselves one by one, in this order.
  const cleaners = names.filter((n) => n.endsWith("_dtor")).map((n) => n.slice(0, -5));
  return (...given) => {
    const get = (name: string) => given[names.indexOf(name)] as Any;
    const [call, fn, runDestructors, fromRetWire, toThis] = [
      get("invoker"),
      given[names.indexOf("fn")],
      get("runDestructors"),
      get("fromRetWire"),
      get("toClassParamWire"),
    ];
    const turn = Array.from({ length: count }, (_, i) => get(`toArg${i}Wire`));
    const clean = cleaners.map((name) => ({
      at: name === "thisWired" ? 0 : Number(/\d+/.exec(name)?.[0]) + 1,
      by: get(`${name}_dtor`),
    }));
    return function (this: unknown, ...args: unknown[]) {
      const destructors: unknown[] | null = list ? [] : null;
      const wired: unknown[] = [method ? toThis(destructors, this) : undefined];
      for (let i = 0; i < count; i++) wired.push((turn[i] as Any)(destructors, args[i]));
      const answer = call(fn, ...(method ? wired : wired.slice(1)));
      if (destructors) runDestructors(destructors);
      else for (const { at, by } of clean) by(wired[at]);
      return answers ? fromRetWire(answer) : undefined;
    };
  };
}

/** Calls out of the engine: read the arguments from memory, call, hand the answer back. */
function caller(names: string[], body: string): ((...given: unknown[]) => Any) | undefined {
  const form =
    /^return function \(handle, methodName, destructorsRef, args\) \{\n(?:return emval_returnValue\(toReturnWire, destructorsRef, )?(toValue\(handle\)|new \(toValue\(handle\)\)|toValue\(handle\)\[getStringOrSymbol\(methodName\)\]|)\(((?:argFromPtr\d+\(args(?:\+\d+)?\)(?:,argFromPtr\d+\(args\+\d+\))*)?)\)\)?;?\n\}$/.exec(
      body.trim(),
    );
  if (!form) return undefined;
  const [, what = "", list = ""] = form;
  const readers = [...list.matchAll(/argFromPtr(\d+)\(args(?:\+(\d+))?\)/g)].map((m) => ({
    name: `argFromPtr${m[1]}`,
    at: Number(m[2] ?? 0),
  }));
  const answers = body.includes("emval_returnValue(");
  return (...given) => {
    const get = (name: string) => given[names.indexOf(name)] as Any;
    const read = readers.map(({ name, at }) => ({ at, from: get(name) }));
    const [toValue, text, back, wire] = [
      get("toValue"),
      get("getStringOrSymbol"),
      get("emval_returnValue"),
      get("toReturnWire"),
    ];
    return (handle, method, destructors, args) => {
      const all = read.map(({ at, from }) => from((args as number) + at));
      let answer: unknown;
      if (what.startsWith("new")) answer = Reflect.construct(toValue(handle) as Any, all);
      else if (what.includes("["))
        answer = (toValue(handle) as Record<PropertyKey, Any>)[text(method) as string]?.(...all);
      else if (what) answer = (toValue(handle) as Any)(...all);
      else answer = all.at(-1);
      return answers ? back(wire, destructors, answer) : undefined;
    };
  };
}

export function withoutEval(native: FunctionConstructor): FunctionConstructor {
  const made = (args: unknown[]) => {
    const body = String(args.at(-1) ?? "");
    const names = args.slice(0, -1).flat().map(String);
    return invoker(names, body) ?? caller(names, body);
  };
  // A minifier may leave out `new`, which means the same here.
  return new Proxy(native, {
    apply: (target, self, args) => made(args) ?? Reflect.apply(target, self, args),
    construct: (target, args, self) => made(args) ?? Reflect.construct(target, args, self),
  });
}
