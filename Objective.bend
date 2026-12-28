import Base

# A candidate is ONE decoded Factorio blueprint (one U32 per byte of the
# version-prefixed, base64-decoded, inflated JSON), placed once. Nothing here
# has a copy count: a layout that has to be stamped or tiled several times to
# meet the request does not serve it. Quantify over raw encodings, not a
# generator-defined type or a shortlist of layouts.
#
# Bind these rules once, independently of the generator:
# - legal checks decoding to exactly one blueprint (never a blueprint book),
#   entity collision boxes, directions, rail and 2x2 grid alignment,
#   placement restrictions (water for offshore pumps, resource tiles for
#   drills, surface conditions), set recipes, modules allowed per entity and
#   recipe, quality, and connections (belts, inserters, pipes and
#   pipe-to-ground, circuit wires, power poles).
# - serves checks that this one blueprint alone sustains the whole request:
#   target rate per output, input budgets (items and fluids per second, at
#   the given quality), power, beacon and module effects, productivity
#   bonuses, allowed entities and waste rules. Startup transients and
#   buffered stock never count as throughput.
# - width and height measure the tight tile rectangle covering every
#   entity's full collision box and every floor tile the blueprint places. items sums the items needed to build the
#   blueprint: each entity, its modules and any other item it places.
#   All three are derived from the blueprint, never reported scores.
def is_minimal(
  -Request: Data,
  request: Request,
  legal: +List<U32> -> Type,
  serves: Request -> +List<U32> -> Type,
  width: +List<U32> -> Nat,
  height: +List<U32> -> Nat,
  items: +List<U32> -> Nat,
  made: +List<U32>
) -> Type:
  legal(made) &
  serves(request, made) &
  {Nat.is_lt(0n, Nat.mul(width(made), height(made))) == True{} : Bool} &
  (@other:+List<U32> ->
    legal(other) ->
    serves(request, other) ->
    no_worse(
      Nat.mul(width(made), height(made)), items(made),
      Nat.mul(width(other), height(other)), items(other)))

# Minimize area first. Cost only breaks ties; equal optima are fine.
def no_worse(a: Nat, cost: Nat, b: Nat, rival_cost: Nat) -> Type:
  {Nat.is_lt(a, b) ||
    (Nat.is_eq(a, b) && Nat.is_le(cost, rival_cost)) == True{} : Bool}

def better(a: Nat, c: Nat, b: Nat, d: Nat) -> Type:
  no_worse(a, c, b, d) & (no_worse(b, d, a, c) -> Empty)

# Proofs about the order
# ----------------------

def truth(b: Bool) -> Type:
  match b:
    case True{}:
      Unit
    case False{}:
      Empty

def false_true(e: {False{} == True{} : Bool}) -> Empty:
  %Equal.sym(Bool, False{}, True{}, e) : truth(_)
  Unit{}

def le_refl(+c: Nat) -> {Nat.is_le(c, c) == True{} : Bool}:
  match c:
    case 0n:
      {==}
    case 1n++p:
      le_refl(p)

def le_trans(+a: Nat, +b: Nat, +c: Nat, x: {Nat.is_le(a, b) == True{} : Bool},
    y: {Nat.is_le(b, c) == True{} : Bool}) -> {Nat.is_le(a, c) == True{} : Bool}:
  match a b c:
    case 0n _ 0n:
      {==}
    case 0n _ 1n++r:
      {==}
    case 1n++p 0n _:
      Empty.absurd({Nat.is_le(1n+p, c) == True{} : Bool}, false_true(x))
    case 1n++p 1n++q 0n:
      Empty.absurd({Nat.is_le(1n+p, 0n) == True{} : Bool}, false_true(y))
    case 1n++p 1n++q 1n++r:
      le_trans(p, q, r, x, y)

def le_total(+a: Nat, +b: Nat) ->
    {Nat.is_le(a, b) == True{} : Bool} | {Nat.is_le(b, a) == True{} : Bool}:
  match a b:
    case 0n 0n:
      Inl{{==}}
    case 0n 1n++q:
      Inl{{==}}
    case 1n++p 0n:
      Inr{{==}}
    case 1n++p 1n++q:
      le_total(p, q)

def refl(+a: Nat, +c: Nat) -> no_worse(a, c, a, c):
  match a:
    case 0n:
      le_refl(c)
    case 1n++p:
      refl(p, c)

def trans(+a1: Nat, +c1: Nat, +a2: Nat, +c2: Nat, +a3: Nat, +c3: Nat,
    x: no_worse(a1, c1, a2, c2), y: no_worse(a2, c2, a3, c3)) -> no_worse(a1, c1, a3, c3):
  match a1 a2 a3:
    case 0n 0n 0n:
      le_trans(c1, c2, c3, x, y)
    case 0n _ 1n++r:
      {==}
    case 0n 1n++q 0n:
      Empty.absurd(no_worse(0n, c1, 0n, c3), false_true(y))
    case 1n++p 0n _:
      Empty.absurd(no_worse(1n+p, c1, a3, c3), false_true(x))
    case 1n++p 1n++q 0n:
      Empty.absurd(no_worse(1n+p, c1, 0n, c3), false_true(y))
    case 1n++p 1n++q 1n++r:
      trans(p, c1, q, c2, r, c3, x, y)

def total(+a: Nat, +c: Nat, +b: Nat, +d: Nat) -> no_worse(a, c, b, d) | no_worse(b, d, a, c):
  match a b:
    case 0n 0n:
      le_total(c, d)
    case 0n 1n++q:
      Inl{{==}}
    case 1n++p 0n:
      Inr{{==}}
    case 1n++p 1n++q:
      total(p, c, q, d)

def smaller_area(+a: Nat, +extra: Nat, +c: Nat, +d: Nat) -> better(a, c, 1n+Nat.add(a, extra), d):
  match a:
    case 0n:
      ({==}, back => false_true(back))
    case 1n++p:
      smaller_area(p, extra, c, d)
