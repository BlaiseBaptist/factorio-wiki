import Base

# The law any Factorio blueprint generator must meet, self-contained so it
# can be stated before the optimizer exists. It mirrors the Mindustry wiki's
# LAWS.bend: same objective, same search contract, Factorio-specific rules.
#
# A candidate is a decoded Factorio blueprint string (one U32 per byte of
# the version-prefixed, base64-decoded, inflated JSON) and the number of
# identical copies stamped. Quantify over raw encodings, not a
# generator-defined type or a shortlist of layouts.
#
# Bind these rules once, independently of the generator:
# - placed checks decoding, entity collision boxes, directions, rail and
#   2x2 grid alignment, placement restrictions (water for offshore pumps,
#   resource tiles for drills, surface conditions), set recipes, modules
#   allowed per entity and recipe, quality, and connections (belts,
#   inserters, pipes and pipe-to-ground, circuit wires, power poles).
# - serves checks sustained production across ALL copies under the same
#   request: target rate per output, input budgets (items and fluids per
#   second, at the given quality), power, beacon and module effects,
#   productivity bonuses, allowed entities and waste rules. Startup
#   transients and buffered stock never count as throughput.
# - width and height measure the tight tile rectangle covering every
#   entity's full collision box. items sums the items needed to build one
#   copy: each entity, its modules and any other item the blueprint places.
#   All three are per copy, derived from the blueprint, never reported scores.

# --- Objective ----------------------------------------------------------

# Minimize total area first. Cost only breaks ties; equal optima are fine.
def no_worse(a: Nat, cost: Nat, b: Nat, rival_cost: Nat) -> Type:
  {Nat.is_lt(a, b) ||
    (Nat.is_eq(a, b) && Nat.is_le(cost, rival_cost)) == True{} : Bool}

def is_minimal(
  -Request: Data,
  request: Request,
  legal: +List<U32> -> Type,
  serves: Request -> +List<U32> -> Nat -> Type,
  width: +List<U32> -> Nat,
  height: +List<U32> -> Nat,
  items: +List<U32> -> Nat,
  made: +List<U32>,
  copies: Nat
) -> Type:
  {Nat.is_lt(0n, copies) == True{} : Bool} &
  legal(made) &
  serves(request, made, copies) &
  {Nat.is_lt(0n, Nat.mul(width(made), height(made))) == True{} : Bool} &
  (@other:+List<U32> -> @count:Nat ->
    {Nat.is_lt(0n, count) == True{} : Bool} ->
    legal(other) ->
    serves(request, other, count) ->
    no_worse(
      Nat.mul(copies, Nat.mul(width(made), height(made))),
      Nat.mul(copies, items(made)),
      Nat.mul(count, Nat.mul(width(other), height(other))),
      Nat.mul(count, items(other))))

# --- Feasibility --------------------------------------------------------

# Empty rectangles are not legal blueprints, including for rivals.
def legal(-placed: +List<U32> -> Type, -w: +List<U32> -> Nat, -h: +List<U32> -> Nat,
  -x: +List<U32>) -> Type:
  placed(x) & {Nat.is_lt(0n, Nat.mul(w(x), h(x))) == True{} : Bool}

# Do not replace this existential with membership in a generator's catalogue.
# In particular a refutation must rule out every positive copy count.
def feasible(
  -R: Data, -r: R, -placed: +List<U32> -> Type, -serves: R -> +List<U32> -> Nat -> Type,
  -w: +List<U32> -> Nat, -h: +List<U32> -> Nat, -items: +List<U32> -> Nat,
  -a: Nat, -c: Nat
) -> Type:
  &x:+List<U32> -> &n:Nat ->
    {Nat.is_lt(0n, n) == True{} : Bool} &
    legal(placed, w, h, x) & serves(r, x, n) &
    {a == Nat.mul(n, Nat.mul(w(x), h(x))) : Nat} &
    {c == Nat.mul(n, items(x)) : Nat}

# --- Search contract ----------------------------------------------------

# A total decision constructs a witness or disproves this exact score.
def decide(P: Type) -> Type:
  P | (P -> Empty)

def impossible(P: Nat -> Type) -> Type:
  @c:Nat -> P(c) -> Empty

# Inclusive cost ceiling. At zero, every strictly positive cost is impossible.
def ceiling(limit: Nat, P: Nat -> Type) -> Type:
  match limit:
    case 0n:
      impossible(c => P(1n+c))
    case 1n+k:
      ceiling(k, c => P(1n+c))

# Definitionally, index(1+k, start) = index(k, 1+start).
def index(k: Nat, start: Nat) -> Nat:
  match k:
    case 0n:
      start
    case 1n+p:
      index(p, 1n+start)

def bounds(P: Nat -> Nat -> Type, a: Nat) -> Type:
  &limit:Nat -> ceiling(limit, c => P(a, index(c, 0n)))

# A ceiling for each area from start through the seed, inclusive.
def limits(n: Nat, P: Nat -> Nat -> Type, start: Nat) -> Type:
  match n:
    case 0n:
      bounds(P, start)
    case 1n+k:
      bounds(P, start) & limits(k, P, 1n+start)

# --- The law ------------------------------------------------------------

# One algorithm for all requests, not a certificate checker. Its inputs
# contain feasibility evidence only: no optimum, shortlist or search trace.
# A legal seed guarantees the search must return a deployment. Withholding
# and returning an unproved seed are not alternatives to constructing it.
law generate:
  for ~P: Nat -> Nat -> Type
  for ~query: @a:Nat -> @c:Nat -> decide(P(a, c))
  for -R: Data
  for -r: R
  for -placed: +List<U32> -> Type
  for -serves: R -> +List<U32> -> Nat -> Type
  for w: +List<U32> -> Nat
  for h: +List<U32> -> Nat
  for items: +List<U32> -> Nat
  for same: {P == (a => c => feasible(R, r, placed, serves, w, h, items, a, c)) : Nat -> Nat -> Type}
  for +area: Nat
  for +cost: Nat
  for seed: P(area, cost)
  for caps: limits(area, P, 0n)
  exs bytes: +List<U32>
  exs copies: Nat
  is_minimal(R, r, x => legal(placed, w, h, x), serves, w, h, items, bytes, copies)
