import Base
import ./Optimize.bend as Opt
import ./Generate.bend as G
import ./Probe.bend as Probe

# Constructive required <= actual: cancel one unit from both sides until
# the requirement is met (Unit) or the supply is exhausted (Empty).
def covers(required: Nat, actual: Nat) -> Data:
  match required:
    case 0n:
      Unit
    case 1n+r:
      match actual:
        case 0n:
          Empty
        case 1n+a:
          covers(r, a)

# The cost ceilings that Laws.generate needs, from one fact about the model:
# a legal blueprint costs at most `price` items per tile of its rectangle.
# items counts entities, their modules and any other placed item. Where
# entities share tiles (rails, or floor tiles under entities), the price must
# cover all of them together.
def priced(-placed: +List<U32> -> Type, -w: +List<U32> -> Nat, -h: +List<U32> -> Nat,
  -items: +List<U32> -> Nat, -price: Nat) -> Type:
  @x:+List<U32> -> Opt.legal(placed, w, h, x) ->
    covers(items(x), Nat.mul(Nat.mul(w(x), h(x)), price))

# Every feasible score at area a costs at most a * price.
def bound(~placed: +List<U32> -> Type, ~w: +List<U32> -> Nat, ~h: +List<U32> -> Nat,
  ~items: +List<U32> -> Nat, ~price: Nat, ~per_tile: priced(placed, w, h, items, price),
  -R: Data, -r: R, -serves: R -> +List<U32> -> Type,
  -a: Nat, -c: Nat, witness: Opt.feasible(R, r, placed, serves, w, h, items, a, c)) ->
    covers(c, Nat.mul(a, price)):
  (+x, legal, runs, size, cost) = witness
  %Equal.sym(Nat, a, Nat.mul(w(x), h(x)), size) : covers(c, Nat.mul(_, price))
  %Equal.sym(Nat, c, items(x), cost) : covers(_, Nat.mul(Nat.mul(w(x), h(x)), price))
  per_tile(x, legal)

# An upper bound on every feasible cost is an inclusive Generate.ceiling.
def below(-Q: Nat -> Type, limit: Nat, upper: @c:Nat -> Q(c) -> covers(c, limit)) ->
    G.ceiling(limit, Q):
  match limit:
    case 0n:
      c => q => upper(1n+c, q)
    case 1n+k:
      below(c => Q(1n+c), k, c => q => upper(1n+c, q))

def feasible(-R: Data, -r: R, -placed: +List<U32> -> Type, -serves: R -> +List<U32> -> Type,
  -w: +List<U32> -> Nat, -h: +List<U32> -> Nat, -items: +List<U32> -> Nat) -> Nat -> Nat -> Type:
  a => c => Opt.feasible(R, r, placed, serves, w, h, items, a, c)

def cap(~placed: +List<U32> -> Type, ~w: +List<U32> -> Nat, ~h: +List<U32> -> Nat,
  ~items: +List<U32> -> Nat, ~price: Nat, ~per_tile: priced(placed, w, h, items, price),
  -R: Data, -r: R, -serves: R -> +List<U32> -> Type, +a: Nat) ->
    G.bounds(feasible(R, r, placed, serves, w, h, items), a):
  (Nat.mul(a, price),
   below(c => Opt.feasible(R, r, placed, serves, w, h, items, a, Probe.index(c, 0n)),
     Nat.mul(a, price),
     c => q => bound(~placed, ~w, ~h, ~items, ~price, ~per_tile, R, r, serves, a, c,
       %Probe.identity(c) : Opt.feasible(R, r, placed, serves, w, h, items, a, _); q)))

# The `caps` argument of Laws.generate for every area through `n`.
# The model, its price and the price proof are templates: fixed at compile time.
def caps(~placed: +List<U32> -> Type, ~w: +List<U32> -> Nat, ~h: +List<U32> -> Nat,
  ~items: +List<U32> -> Nat, ~price: Nat, ~per_tile: priced(placed, w, h, items, price),
  -R: Data, -r: R, -serves: R -> +List<U32> -> Type, n: Nat, +start: Nat) ->
    G.limits(n, feasible(R, r, placed, serves, w, h, items), start):
  match n:
    case 0n:
      cap(~placed, ~w, ~h, ~items, ~price, ~per_tile, R, r, serves, start)
    case 1n+k:
      (cap(~placed, ~w, ~h, ~items, ~price, ~per_tile, R, r, serves, start),
       caps(~placed, ~w, ~h, ~items, ~price, ~per_tile, R, r, serves, k, 1n+start))
