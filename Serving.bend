import Base
import ./Objective.bend as Laws

# Make a blueprint: one decision and at most one blueprint per export, never a
# count of copies. A refusal carries no bytes.
type Response is Data:
  Withheld{}
  Blueprint{bytes: +List<U32>}

def expected(-P: Type, proof: Maybe<P>, bytes: +List<U32>) -> Response:
  match proof:
    case None{}:
      Withheld{}
    case Some{p}:
      Blueprint{bytes}

def safe(
  -Request: Data, request: Request,
  legal: +List<U32> -> Type, serves: Request -> +List<U32> -> Type,
  width: +List<U32> -> Nat, height: +List<U32> -> Nat, items: +List<U32> -> Nat,
  response: Response
) -> Type:
  match response:
    case Withheld{}:
      Unit
    case Blueprint{bytes}:
      Laws.is_minimal(Request, request, legal, serves, width, height, items, bytes)

# A certificate is evidence about this request and this exact blueprint,
# not a flag from the generator. No certificate means no blueprint. Conversely,
# withholding everything cannot satisfy the law when a certificate is present.
law every_served_blueprint_is_minimal:
  for -Request: Data
  for -request: Request
  for -legal: +List<U32> -> Type
  for -serves: Request -> +List<U32> -> Type
  for -width: +List<U32> -> Nat
  for -height: +List<U32> -> Nat
  for -items: +List<U32> -> Nat
  for bytes: +List<U32>
  for proof: Maybe<Laws.is_minimal(Request, request, legal, serves, width, height, items, bytes)>
  exs response: Response
  safe(Request, request, legal, serves, width, height, items, response) &
  {response == expected(Laws.is_minimal(Request, request, legal, serves, width, height, items, bytes),
    proof, bytes) : Response}
