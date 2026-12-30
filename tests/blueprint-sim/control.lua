-- Pastes each blueprint from cases.lua onto its own surface, feeds the marked inlets at the stated rates
-- and measures what reaches the outlets. run.mjs writes cases.lua and reads the results.
local cases = require("cases")
local WARM, MEASURE = cases.warm, cases.measure

local function build(i, c)
  local errors = {}
  local function fail(s) if #errors < 6 then errors[#errors + 1] = s end end
  local s = game.create_surface("case-" .. i, { width = c.w + 80, height = c.h + 80, default_enable_all_autoplace_controls = false })
  local x0, y0 = -math.floor(c.w / 2), -math.floor(c.h / 2)
  s.request_to_generate_chunks({ 0, 0 }, math.ceil(math.max(c.w, c.h) / 64) + 2)
  s.force_generate_chunk_requests()
  for _, e in pairs(s.find_entities()) do e.destroy() end
  local tiles = {}
  for x = x0 - 12, x0 + c.w + 12 do for y = y0 - 12, y0 + c.h + 12 do tiles[#tiles + 1] = { name = "concrete", position = { x, y } } end end
  s.set_tiles(tiles)
  s.always_day = true

  local inv = game.create_inventory(1)
  inv.insert("blueprint")
  if inv[1].import_stack(c.bp) ~= 0 then return { errors = { "the string did not import" } } end
  local list = inv[1].get_blueprint_entities() or {}
  if #list ~= c.count then fail("imported " .. #list .. " of " .. c.count .. " entities") end
  local min_x, min_y = math.huge, math.huge
  for _, e in pairs(list) do
    min_x = math.min(min_x, e.position.x); min_y = math.min(min_y, e.position.y)
    -- Some recipes and machines only work on one planet; give this surface what they ask for.
    local conds = { prototypes.entity[e.name].surface_conditions, e.recipe and prototypes.recipe[e.recipe].surface_conditions }
    for _, cs in pairs(conds) do for _, q in pairs(cs) do
      local v = s.get_property(q.property)
      if v < q.min then s.set_property(q.property, q.min) elseif v > q.max then s.set_property(q.property, q.max) end
    end end
  end
  local ghosts = inv[1].build_blueprint { surface = s, force = "player", position = { 0, 0 }, build_mode = defines.build_mode.forced }
  if #ghosts ~= c.count then fail("placed " .. #ghosts .. " of " .. c.count .. " entities") end
  local gx, gy = math.huge, math.huge
  for _, g in pairs(ghosts) do gx = math.min(gx, g.position.x); gy = math.min(gy, g.position.y) end
  local dx, dy = gx - min_x, gy - min_y
  local built = {}
  for _, g in pairs(ghosts) do
    local name = g.ghost_name
    local _, e, proxy = g.revive()
    if not e then fail("could not build " .. name)
    else
      built[#built + 1] = e
      if proxy then
        for _, p in pairs(proxy.insert_plan) do for _, at in pairs(p.items.in_inventory) do
          e.get_inventory(at.inventory)[at.stack + 1].set_stack { name = p.id.name, count = 1 }
        end end
        if proxy.valid then proxy.destroy() end
      end
    end
  end

  -- Power: one supply wired to the pole nearest an edge.
  local best, dist, ox, oy
  for _, e in pairs(built) do if e.type == "electric-pole" then
    local px, py = e.position.x - dx, e.position.y - dy
    for _, o in pairs { { py, 0, -1 }, { c.h - py, 0, 1 }, { px, -1, 0 }, { c.w - px, 1, 0 } } do
      if not dist or o[1] < dist then best, dist, ox, oy = e, o[1], o[2], o[3] end
    end
  end end
  if best then
    local d = dist + 1
    local p = s.create_entity { name = "medium-electric-pole", position = { best.position.x + ox * d, best.position.y + oy * d }, force = "player" }
    local eei = s.create_entity { name = "electric-energy-interface", position = { p.position.x + ox * 2, p.position.y + oy * 2 }, force = "player" }
    eei.electric_buffer_size = 1e12; eei.power_production = 1e11; eei.energy = 1e12
    if p.electric_network_id ~= best.electric_network_id then fail("could not reach the poles") end
    for _, e in pairs(built) do
      if e.type == "electric-pole" and e.electric_network_id ~= best.electric_network_id then fail("a pole is on another network") end
      if e.prototype.electric_energy_source_prototype and not e.is_connected_to_electric_network() then fail(e.name .. " has no power") end
    end
  end

  local ports = {}
  for _, p in pairs(c.ports) do
    local e = s.find_entities_filtered { position = { p.x + 0.5 + dx, p.y + 0.5 + dy }, radius = 0.2, type = { "transport-belt", "underground-belt", "splitter", "pipe", "pipe-to-ground" } }[1]
    if not e then fail("nothing at the port for " .. p.name)
    else ports[#ports + 1] = { e = e, role = p.role, fluid = p.fluid, name = p.name, rate = p.rate, stack = p.stack, meter = p.meter, tokens = 0, count = 0 } end
  end
  return { errors = errors, ports = ports, built = built, surface = s }
end

script.on_init(function()
  for _, r in pairs(game.forces.player.recipes) do r.enabled = true end
  game.forces.player.belt_stack_size_bonus = cases.stack - 1
  storage.runs = {}
  for i, c in ipairs(cases.list) do
    local ok, r = pcall(build, i, c)
    storage.runs[i] = ok and r or { errors = { tostring(r) } }
  end
end)

local function serve(p, measuring)
  local e = p.e
  if not e.valid then return end
  local metered = p.role == "in" and measuring or p.meter
  if metered then p.tokens = math.min(p.tokens + p.rate / 60, math.max(16, p.rate / 6)) end
  local most = metered and p.tokens or 1e6
  if p.fluid then
    local n
    if p.role == "in" then
      local temp = p.name == "steam" and 165 or nil
      n = most > 0 and e.add_fluid_segment_fluid(1, { name = p.name, amount = math.min(most, 2000), temperature = temp }) or 0
    else
      local f = e.get_fluid_segment_fluid(1)
      if f and f.name ~= p.name then p.wrong = f.name end
      n = f and most > 0 and (e.remove_fluid_segment_fluid(1, math.min(most, f.amount)) or { amount = 0 }).amount or 0
    end
    if metered then p.tokens = p.tokens - n end
    if measuring then p.count = p.count + n end
    return
  end
  for l = 1, 2 do
    local line = e.get_transport_line(l)
    if p.role == "in" then
      if most >= p.stack and line.can_insert_at_back() and line.insert_at_back({ name = p.name, count = p.stack }, p.stack) then
        most = most - p.stack
        if metered then p.tokens = p.tokens - p.stack end
        if measuring then p.count = p.count + p.stack end
      end
    else
      for _, it in pairs(line.get_contents()) do
        if it.name ~= p.name then p.wrong = it.name end
        local n = math.min(it.count, math.floor(most))
        if n > 0 then
          n = line.remove_item { name = it.name, count = n }
          most = most - n
          if metered then p.tokens = p.tokens - n end
          if measuring then p.count = p.count + n end
        end
      end
    end
  end
end

local function made(s)
  local out = {}
  for _, st in pairs { game.forces.player.get_item_production_statistics(s), game.forces.player.get_fluid_production_statistics(s) } do
    for n, v in pairs(st.input_counts) do out[n] = v end
  end
  return out
end

script.on_event(defines.events.on_tick, function(ev)
  local t = ev.tick
  if storage.done then return end
  for _, r in pairs(storage.runs) do for _, p in pairs(r.ports or {}) do serve(p, t >= WARM) end end
  if t == WARM then for _, r in pairs(storage.runs) do if r.surface then r.before = made(r.surface) end end end
  if t < WARM + MEASURE then return end
  storage.done = true
  local out = {}
  for i, r in ipairs(storage.runs) do
    local ports, states = {}, {}
    for _, p in pairs(r.ports or {}) do ports[#ports + 1] = { role = p.role, name = p.name, rate = p.rate, got = p.count * 60 / MEASURE, wrong = p.wrong } end
    for _, e in pairs(r.built or {}) do
      if e.valid and (e.type == "assembling-machine" or e.type == "furnace") then
        local rec = e.get_recipe()
        local k = (rec and rec.name or e.name) .. ": "
        for n, v in pairs(defines.entity_status) do if v == e.status then k = k .. n end end
        states[k] = (states[k] or 0) + 1
      end
    end
    local rates = {}
    if r.surface then for n, v in pairs(made(r.surface)) do rates[n] = (v - (r.before[n] or 0)) * 60 / MEASURE end end
    out[i] = { made = rates, name = cases.list[i].name, errors = r.errors, ports = ports, states = states }
  end
  helpers.write_file("results.json", helpers.table_to_json(out))
end)
