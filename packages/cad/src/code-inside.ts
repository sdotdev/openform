/*
 * What runs inside the sealed box, before the part's own code. It is text,
 * because it is compiled in there and not here. It is only a comfort for the
 * code of the part: nothing here is trusted, and `code.ts` checks every call.
 */
export const INSIDE = `(function (send, kinds, finders, functions) {
  "use strict";
  const { parse, stringify } = JSON;
  const numbers = new WeakMap();
  const pack = (value) => {
    if (typeof value === "function") return { find: record(value) };
    if (value === undefined) return { none: true };
    if (typeof value === "number" && !Number.isFinite(value)) throw new TypeError("A number is missing or not finite.");
    if (value === null || typeof value !== "object") return { is: value };
    if (numbers.has(value)) return { ref: numbers.get(value) };
    if (Array.isArray(value)) return { list: value.map(pack) };
    return { map: Object.entries(value).map(([key, inner]) => [key, pack(inner)]) };
  };
  // A filter such as (e) => e.inDirection("Z") is not run on edges. It is written down, and done outside.
  const record = (filter) => {
    const steps = [];
    const finder = {};
    for (const name of finders) {
      finder[name] = (...given) => {
        steps.push([name, given.map(pack)]);
        return finder;
      };
    }
    filter(finder);
    return steps;
  };
  const call = (at, name, given) => {
    const answer = parse(send(stringify([at, name, given.map(pack)])));
    if ("error" in answer) throw new Error(answer.error);
    if (!("ref" in answer)) return answer.is;
    const made = {};
    for (const method of kinds[answer.kind]) made[method] = (...more) => call(answer.ref, method, more);
    numbers.set(made, answer.ref);
    return Object.freeze(made);
  };
  const cad = {};
  for (const name of functions) cad[name] = (...given) => call(0, name, given);
  Object.freeze(cad);
  Math.random = () => {
    throw new Error("Math.random would give another part each time. Use fixed numbers.");
  };
  return (sizes, main) => {
    const made = main(cad, sizes);
    const list = (Array.isArray(made) ? made : [made]).map((one) => (numbers.has(one) ? { shape: one } : one));
    return stringify(list.map(({ shape, name, colour }) => ({ ref: numbers.get(shape), name, colour })));
  };
})`;
