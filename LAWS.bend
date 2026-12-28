import Base
import ./Objective.bend as Objective
import ./Optimize.bend as Opt
import ./Generate.bend as G

# The order. A blueprint scores (a, c): a tiles in its rectangle and c items
# to build it. Smaller area wins, then fewer items.

law order_refl:
  for +a: Nat
  for +c: Nat
  Objective.no_worse(a, c, a, c)

law order_trans:
  for +a1: Nat
  for +c1: Nat
  for +a2: Nat
  for +c2: Nat
  for +a3: Nat
  for +c3: Nat
  for x: Objective.no_worse(a1, c1, a2, c2)
  for y: Objective.no_worse(a2, c2, a3, c3)
  Objective.no_worse(a1, c1, a3, c3)

law order_total:
  for +a: Nat
  for +c: Nat
  for +b: Nat
  for +d: Nat
  Objective.no_worse(a, c, b, d) | Objective.no_worse(b, d, a, c)

# Any larger area is strictly worse, whatever either blueprint costs.
law smaller_area:
  for +a: Nat
  for +extra: Nat
  for +c: Nat
  for +d: Nat
  Objective.better(a, c, 1n+Nat.add(a, extra), d)

# One algorithm for all requests, not a certificate checker. The request r is
# a runtime input, so one compiled program serves them all; P and query are
# fixed at compile time but must handle every request. P(r, a, c) holds when
# one blueprint of a tiles and c items serves r by itself; same ties P to the
# model for every request, not only the one being run. The other inputs
# contain feasibility evidence only: no optimum, shortlist or search trace.
# The result is exactly one blueprint: there is no copy count to return, so
# tiling cannot stand in for a layout that meets the whole request.
# A legal seed guarantees the search must return a blueprint. Withholding
# and returning an unproved seed are not alternatives to constructing it.
law generate:
  for ~R: Data
  for ~P: R -> Nat -> Nat -> Type
  for ~query: @r:R -> @a:Nat -> @c:Nat -> G.decide(P(r, a, c))
  for +r: R
  for -placed: +List<U32> -> Type
  for -serves: R -> +List<U32> -> Type
  for w: +List<U32> -> Nat
  for h: +List<U32> -> Nat
  for items: +List<U32> -> Nat
  for same: @q:R -> {P(q) == (a => c => Opt.feasible(R, q, placed, serves, w, h, items, a, c)) : Nat -> Nat -> Type}
  for +area: Nat
  for +cost: Nat
  for seed: P(r, area, cost)
  for caps: G.limits(area, P(r), 0n)
  exs bytes: +List<U32>
  Objective.is_minimal(R, r, x => Opt.legal(placed, w, h, x), serves, w, h, items, bytes)
