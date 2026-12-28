import Base
import ../Probe.bend as Probe
import ../Delivery.bend as Delivery
import ../Serving.bend as Serving
import ../Search.bend as Search
import ../Optimize.bend as Opt
import ../Objective.bend as Objective

# Synthetic model with infinitely many encodings. Every encoding has one unit
# of area and one item of cost. There is no finite shortlist: excluding zero
# must work for arbitrary bytes.
def one(x: +List<U32>) -> Nat:
  1n

def valid(x: +List<U32>) -> Type:
  Unit

def runs(r: Unit, x: +List<U32>) -> Type:
  Unit

def possible(a: Nat, c: Nat) -> Type:
  Opt.feasible(Unit, Unit{}, valid, runs, one, one, one, a, c)

def zero(n: Nat) -> Type:
  match n:
    case 0n:
      Unit
    case 1n+k:
      Empty

def absurd(e: {0n == 1n : Nat}) -> Empty:
  %e : zero(_)
  Unit{}

def no_tiles(-t: Nat, e: {0n == t : Nat}, pos: {Nat.is_lt(0n, t) == True{} : Bool}) -> Empty:
  Objective.false_true(
    (%Equal.sym(Nat, 0n, t, e) : {Nat.is_lt(0n, _) == True{} : Bool}; pos))

def no_area(-c: Nat, witness: possible(0n, c)) -> Empty:
  (x, placement, production, area, cost) = witness
  absurd(area)

def no_cost(witness: possible(1n, 0n)) -> Empty:
  (x, placement, production, area, cost) = witness
  absurd(cost)

def area(a: Nat) -> Probe.area_decision(c => possible(a, c)):
  match a:
    case 0n:
      Some{Inl{c => p => no_area(c, p)}}
    case 1n+p:
      Some{Inr{3n}}

def cost(a: Nat, c: Nat) -> Probe.decision(possible(a, c)):
  match a:
    case 0n:
      None{}
    case 1n+p:
      match p:
        case 0n:
          match c:
            case 0n:
              Some{Inr{no_cost}}
            case 1n+d:
              match d:
                case 0n:
                  Some{Inl{([42], (Unit{}, {==}), Unit{}, {==}, {==})}}
                case 1n+k:
                  None{}
        case 1n+k:
          None{}

def reply(-e: Maybe<Search.minimum(possible)>,
  result: &x:Serving.Response ->
    Serving.safe(Unit, Unit{}, y => Opt.legal(valid, one, one, y), runs, one, one, one, x) &
    {Delivery.exported(x) == Delivery.present(Search.minimum(possible), e) : Bool}
) -> Serving.Response:
  (x, proof) = result
  x

def answer(evidence: Maybe<Search.minimum(possible)>) -> Serving.Response:
  reply(evidence, Delivery.generate(Unit, Unit{}, valid, runs, one, one, one, evidence))

def delivers() -> {answer(Probe.solve(~possible, ~area, ~cost, 3n)) == Serving.Blueprint{[42]} : Serving.Response}:
  {==}

def withholds() -> {answer(Probe.solve(~possible, ~area, ~cost, 0n)) == Serving.Withheld{} : Serving.Response}:
  {==}

# An unresolved smaller score cannot be skipped to take a later witness.
def unknown_area(a: Nat) -> Probe.area_decision(c => possible(a, c)):
  match a:
    case 0n:
      None{}
    case 1n+p:
      Some{Inr{3n}}

def unknown_cost(a: Nat, c: Nat) -> Probe.decision(possible(a, c)):
  match c:
    case 0n:
      None{}
    case 1n+p:
      cost(a, 1n+p)

def area_gap() -> {answer(Probe.solve(~possible, ~unknown_area, ~cost, 3n)) == Serving.Withheld{} : Serving.Response}:
  {==}

def cost_gap() -> {answer(Probe.solve(~possible, ~area, ~unknown_cost, 3n)) == Serving.Withheld{} : Serving.Response}:
  {==}

def short_budget(a: Nat) -> Probe.area_decision(c => possible(a, c)):
  match a:
    case 0n:
      Some{Inl{c => p => no_area(c, p)}}
    case 1n+p:
      Some{Inr{0n}}

def cost_limit() -> {answer(Probe.solve(~possible, ~short_budget, ~cost, 3n)) == Serving.Withheld{} : Serving.Response}:
  {==}
