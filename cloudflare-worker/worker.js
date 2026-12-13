/**
 * Open Ambilight v4.1 — Free-Tier Cloudflare Workers AI + KV Shared Cue Cache.
 * Supports dynamic prompt directives, compactness budgets & model switching on the fly!
 *
 * Free Tier Scaling Math:
 *  - Workers Free: 100,000 requests/day + 100,000 KV reads/day ($0)
 *  - Workers AI Free: 10,000 Neurons/day ($0, zero surprise overages)
 *  - Each brand-new song cue sheet uses ~20–35 Neurons (~300–500 new songs/day)
 *  - Every cached song replay uses 0 Neurons and responds in ~15ms globally!
 *
 * Local Private Deploy (never commits your KV ID to GitHub):
 *   1) wrangler kv namespace create CUE_CACHE
 *   2) Copy wrangler.toml -> wrangler.local.toml (gitignored) & paste your KV id
 *   3) wrangler deploy -c wrangler.local.toml
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

const ALLOWED_MODELS = new Set([
  '@cf/meta/llama-3.1-8b-instruct-fast',
  '@cf/meta/llama-3.2-3b-instruct',
  '@cf/meta/llama-3.1-8b-instruct',
  '@cf/qwen/qwen2.5-coder-32b-instruct',
  '@cf/mistral/mistral-7b-instruct-v0.2-lora',
]);

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

function buildPrompt(track, artist, mood, directive, compactness) {
  const cueCount = compactness === 'compact' ? 4 : compactness === 'rich' ? 6 : 5;
  const lines = [
    `You are a headlining Red Rocks & touring concert lighting designer choreographing the exact song "${track}" by "${artist}"${mood ? ` (${mood})` : ''}.`,
    `Think deeply about THIS exact song's unique tempo, instruments, emotional contrast, build-ups, and drops. Invent a bespoke 3-hex color world (customPalette) unique to this song, pick expressive optical textures (sparkle/glitter/strobe/gate/bokeh), musical transitions (snap_cut or blackout_slam for drops, smooth_fade for breakdowns/verses, center_wipe for builds), and continuous DNA knobs (sparkle, strobe, contrast, speed, decay). Design EXACTLY ${cueCount} distinct cues (never more than ${cueCount}) covering breakdown, verse, build, and 2 distinct drop/climax looks.`,
  ];
  if (directive) {
    lines.push(`Director Style Directive: ${directive}`);
  }
  lines.push(
    `Return ONLY minified single-line valid JSON (no newlines, no markdown). Allowed IDs:`,
    `genre: edm_redrocks|house_club|dnb_dubstep|rock_metal|hiphop_trap|synthwave_pop|classical_cinematic|lofi_acoustic`,
    `palette: red_rocks|cyber_laser|odesza_gold|bass_temple|blood_tungsten|outrun_neon|arctic_beam|molten_solar|emerald_forest|royal_velvet|acoustic_hearth|festival_prism`,
    `wash: canyon_wash|bass_horizon|velvet_void|liquid_plasma|eq_5band|dual_stage|ember_glow|spectrum_curtain`,
    `phaser: squeeze_fanout|melody_comet|truss_rocket|daft_matrix|odesza_drumline|laser_intersect|vocal_followspot|moving_lasers|kick_shockwave|bpm_chase|bass_clash|firework_bursts|color_bump|vocal_ribbons|disco_marquee|orchestral_swell|dnb_razor_scan|psychedelic_prism`,
    `accent: none|pyro_cannon|blinders|hihat_starlight|snare_strobe|rim_flash|strip_hop_strobe|prism_kick`,
    `texture: none|champagne_glitter|fairy_twinkle|camera_pop_strobe|club_dual_strobe|hyper_strobe|stutter_gate|plasma_crackle|mirror_ball|meteor_rain|warm_bokeh|heartbeat_pulse`,
    `transition: snap_cut|blackout_slam|center_wipe|smooth_fade`,
    `symmetry: linear|center_wings|dual_wings|per_strip|odd_even_strips|strip_cascade|ping_pong|center_out_strips`,
    `groups: center|wings|truss|floor|rim|ambient`,
    `Schema: {"genre":"...","palette":"...","customPalette":["#hex1","#hex2","#hex3"],"bpm":136,"storyArc":"1 vivid sentence","cues":[{"atSec":0,"section":"breakdown|verse|build|drop","label":"Emotional Beat","customPalette":["#hex1","#hex2","#hex3"],"wash":"...","phaser":"...","accent":"...","texture":"...","symmetry":"...","transition":"...","sparkle":0.5,"strobe":0.6,"contrast":0.4,"speed":1.0,"decay":0.3,"groups":["center"]}]} (EXACTLY ${cueCount} cues).`
  );
  return lines.join('\n');
}

function buildDesignPrompt(userPrompt, layoutName) {
  return [
    `You are an award-winning architectural & holiday exterior lighting designer (like JellyFish / xLights / Disney Imagineering).`,
    `Design a cohesive multi-zone LED lighting look for a "${layoutName}" layout based on this prompt: "${userPrompt}".`,
    `Zone roles: truss (roof peaks/gables), center (main eaves/soffits), wings (windows/garage), rim (porch columns/pillars), floor (pathway/patio), ambient (yard trees).`,
    `Return ONLY minified single-line valid JSON (no markdown).`,
    `Allowed motion IDs: twinkle|icicle_drip|barber_pole|fireworks|flicker_hearth|aurora_wave|lightning_storm|architectural_pools|parade_chase|lantern_float`,
    `Schema: {"name":"Short Festive Title","holidayTag":"Holiday/Theme","description":"1 vivid sentence explaining how each architectural zone is lit","palette":["#hex1","#hex2","#hex3"],"motion":"...","speed":0.85,"twinkle":0.55,"sparkleColor":"#ffffff","zones":{"truss":{"palette":["#hex"],"motion":"..."},"center":{"palette":["#hex"],"motion":"..."},"wings":{"palette":["#hex"],"motion":"..."},"rim":{"palette":["#hex"],"motion":"..."},"floor":{"palette":["#hex"],"motion":"..."},"ambient":{"palette":["#hex"],"motion":"..."}}}`,
  ].join('\n');
}

function parseJsonSafe(rawText) {
  const cleaned = String(rawText || '').replace(/```json|```/gi, '').trim();
  const s = cleaned.indexOf('{');
  if (s === -1) throw new Error('Model returned non-JSON cue sheet');
  const slice = cleaned.slice(s);
  const e = slice.lastIndexOf('}');
  if (e > 0) {
    try {
      return JSON.parse(slice.slice(0, e + 1));
    } catch {
      // Fall through to truncation recovery below
    }
  }
  // Truncation recovery: salvage all complete cue objects before the cutoff
  const cuesIdx = slice.indexOf('"cues"');
  if (cuesIdx !== -1) {
    const lastCompleteCueEnd = slice.lastIndexOf('},{');
    if (lastCompleteCueEnd > cuesIdx) {
      return JSON.parse(slice.slice(0, lastCompleteCueEnd + 1) + ']}');
    }
  }
  throw new Error('Model returned malformed JSON cue sheet');
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return jsonResponse({
        ok: true,
        service: 'open-ambilight-ai-director',
        kvBound: Boolean(env.CUE_CACHE),
        models: Array.from(ALLOWED_MODELS),
      });
    }

    if (url.pathname === '/api/design' && request.method === 'POST') {
      try {
        const body = await request.json();
        const userPrompt = String(body.prompt || '').trim().slice(0, 320);
        const layoutName = String(body.layoutName || 'classic_house').trim().slice(0, 48);
        const requestedModel = typeof body.model === 'string' && ALLOWED_MODELS.has(body.model)
          ? body.model
          : '@cf/meta/llama-3.1-8b-instruct-fast';
        const forceRefresh = Boolean(body.forceRefresh);
        if (!userPrompt) return jsonResponse({ error: 'Missing design prompt' }, 400);

        const cacheKey = `design:v1:${layoutName.toLowerCase()}::${userPrompt.toLowerCase().slice(0, 120)}`;
        if (env.CUE_CACHE && !forceRefresh) {
          const hit = await env.CUE_CACHE.get(cacheKey, { type: 'json' });
          if (hit) return jsonResponse({ cached: true, model: requestedModel, design: hit });
        }

        const aiRes = await env.AI.run(requestedModel, {
          messages: [
            { role: 'system', content: 'Output strictly valid minified JSON matching the requested architectural lighting schema. Never include markdown fences or prose.' },
            { role: 'user', content: buildDesignPrompt(userPrompt, layoutName) },
          ],
          max_tokens: 780,
          temperature: 0.45,
          response_format: { type: 'json_object' },
        });
        const rawVal = aiRes?.response;
        const design = rawVal && typeof rawVal === 'object' ? rawVal : parseJsonSafe(rawVal);

        if (env.CUE_CACHE) {
          await env.CUE_CACHE.put(cacheKey, JSON.stringify(design), { expirationTtl: 60 * 60 * 24 * 180 });
        }
        return jsonResponse({ cached: false, model: requestedModel, design });
      } catch (err) {
        return jsonResponse({ error: String(err?.message || err) }, 500);
      }
    }

    if (url.pathname !== '/api/cue' || request.method !== 'POST') {
      return jsonResponse({ error: 'POST /api/cue or POST /api/design' }, 404);
    }

    try {
      const body = await request.json();
      const track = String(body.track || '').trim().slice(0, 80);
      const artist = String(body.artist || '').trim().slice(0, 80);
      const mood = String(body.mood || '').trim().slice(0, 60);
      const directive = String(body.directive || '').trim().slice(0, 180);
      const compactness = ['compact', 'balanced', 'rich'].includes(body.compactness) ? body.compactness : 'balanced';
      const customPrompt = typeof body.customPrompt === 'string' ? body.customPrompt.trim().slice(0, 1800) : '';
      const requestedModel = typeof body.model === 'string' && ALLOWED_MODELS.has(body.model)
        ? body.model
        : '@cf/meta/llama-3.1-8b-instruct-fast';
      const forceRefresh = Boolean(body.forceRefresh);

      if (!track) return jsonResponse({ error: 'Missing track title' }, 400);

      const styleHash = (directive || mood || compactness).toLowerCase().slice(0, 40);
      const cacheKey = `cue:v4:${track.toLowerCase()}::${artist.toLowerCase()}::${styleHash}`;

      // 1. Check Shared Global KV Cache first (0 Neurons!)
      if (env.CUE_CACHE && !forceRefresh && !customPrompt) {
        const hit = await env.CUE_CACHE.get(cacheKey, { type: 'json' });
        if (hit) {
          return jsonResponse({ cached: true, model: requestedModel, cueSheet: hit });
        }
      }

      // 2. Cache miss -> run compact fast Workers AI model with native JSON mode
      const maxTokens = compactness === 'compact' ? 760 : compactness === 'rich' ? 1280 : 1020;
      const prompt = customPrompt || buildPrompt(track, artist, mood, directive, compactness);

      const aiRes = await env.AI.run(requestedModel, {
        messages: [
          { role: 'system', content: 'Output strictly valid minified JSON matching the requested schema. Never include markdown fences or prose.' },
          { role: 'user', content: prompt },
        ],
        max_tokens: maxTokens,
        temperature: 0.45,
        response_format: { type: 'json_object' },
      });

      const rawVal = aiRes?.response;
      const cueSheet = rawVal && typeof rawVal === 'object' ? rawVal : parseJsonSafe(rawVal);

      // 3. Store in KV for 180 days so future replays cost 0 Neurons!
      if (env.CUE_CACHE && !customPrompt) {
        await env.CUE_CACHE.put(cacheKey, JSON.stringify(cueSheet), { expirationTtl: 60 * 60 * 24 * 180 });
      }

      return jsonResponse({ cached: false, model: requestedModel, cueSheet });
    } catch (err) {
      return jsonResponse({ error: String(err?.message || err) }, 500);
    }
  },
};
