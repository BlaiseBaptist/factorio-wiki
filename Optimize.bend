import Base
import ./Objective.bend as Laws
import ./Search.bend as Search

# The fixed model supplies placement and service for arbitrary byte strings.
# Empty rectangles are not legal blueprints, including for rivals.
def legal(-placed: +List<U32> -> Type, -w: +List<U32> -> Nat, -h: +List<U32> -> Nat,
  -x: +List<U32>) -> Type:
  placed(x) & {Nat.is_lt(0n, Nat.mul(w(x), h(x))) == True{} : Bool}

# Do not replace this existential with membership in a generator's catalogue.
def feasible(
  -R: Data, -r: R, -placed: +List<U32> -> Type, -serves: R -> +List<U32> -> Type,
  -w: +List<U32> -> Nat, -h: +List<U32> -> Nat, -items: +List<U32> -> Nat,
  -a: Nat, -c: Nat
) -> Type:
  &x:+List<U32> ->
    legal(placed, w, h, x) & serves(r, x) &
    {a == Nat.mul(w(x), h(x)) : Nat} &
    {c == items(x) : Nat}

def against(
  -R: Data, -r: R, -placed: +List<U32> -> Type, -serves: R -> +List<U32> -> Type,
  w: +List<U32> -> Nat, h: +List<U32> -> Nat, items: +List<U32> -> Nat,
  -a: Nat, -c: Nat,
  best: @b:Nat -> @d:Nat -> feasible(R, r, placed, serves, w, h, items, b, d) -> Laws.no_worse(a, c, b, d),
  +x: +List<U32>, valid: legal(placed, w, h, x), runs: serves(r, x)
) -> Laws.no_worse(a, c, Nat.mul(w(x), h(x)), items(x)):
  best(Nat.mul(w(x), h(x)), items(x), (x, valid, runs, {==}, {==}))

def result(
  -R: Data, -r: R, -placed: +List<U32> -> Type, -serves: R -> +List<U32> -> Type,
  -w: +List<U32> -> Nat, -h: +List<U32> -> Nat, -items: +List<U32> -> Nat
) -> Type:
  &x:+List<U32> ->
    Laws.is_minimal(R, r, y => legal(placed, w, h, y), serves, w, h, items, x)

def twice(-A: Data, -B: Type, +value: A, use: A -> A -> B) -> B:
  use(value, value)

def certify(
  -R: Data, -r: R, -placed: +List<U32> -> Type, -serves: R -> +List<U32> -> Type,
  w: +List<U32> -> Nat, h: +List<U32> -> Nat, items: +List<U32> -> Nat,
  solution: Search.minimum(a => c => feasible(R, r, placed, serves, w, h, items, a, c))
) -> result(R, r, placed, serves, w, h, items):
  (a, c, (x, (placed_ok, nonempty), runs, area, cost), best) = solution
  twice({Nat.is_lt(0n, Nat.mul(w(x), h(x))) == True{} : Bool},
    result(R, r, placed, serves, w, h, items), nonempty, first => second =>
    (x, (placed_ok, first), runs, second,
    y => ok => works =>
      %area : Laws.no_worse(_, items(x), Nat.mul(w(y), h(y)), items(y))
      %cost : Laws.no_worse(a, _, Nat.mul(w(y), h(y)), items(y))
      against(R, r, placed, serves, w, h, items, a, c, best, y, ok, works)))
