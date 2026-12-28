import Base
import ./LAWS.bend as Laws
import ./Objective.bend as Objective
import ./Generate.bend as G
import ./Optimize.bend as Opt
import ./Search.bend as Search

def Laws.generate(R, P, query, r, placed, serves, w, h, items, same, area, cost, seed, caps):
  Opt.certify(R, r, placed, serves, w, h, items,
    (%same(r) : Search.minimum(_)
     G.minimize(~R, ~P, ~query, r, area, cost, seed, caps)))

def Laws.order_refl(a, c):
  Objective.refl(a, c)

def Laws.order_trans(a1, c1, a2, c2, a3, c3, x, y):
  Objective.trans(a1, c1, a2, c2, a3, c3, x, y)

def Laws.order_total(a, c, b, d):
  Objective.total(a, c, b, d)

def Laws.smaller_area(a, extra, c, d):
  Objective.smaller_area(a, extra, c, d)
