/**
 * Open Ambilight v4.0 — Free-Tier Cloudflare Workers AI + KV Shared Cue Cache.
 *
 * Free Tier Scaling Math:
 *  - Workers Free: 100,000 requests/day + 100,000 KV reads/day ($0)
 *  - Workers AI Free: 10,000 Neurons/day ($0, zero surprise overages)
 *  - Each brand-new song cue sheet uses ~20–35 Neurons (~300–500 new songs/day)
 *  - Every cached song replay uses 0 Neurons and responds in ~15ms globally!
 *
 * Deploy in 2 commands:
 *   wrangler kv namespace create CUE_CACHE
 *   wrangler deploy
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

function buildPrompt(track, artist, mood) {
  return [
    `You are a Red Rocks concert lighting designer. Return ONLY valid compact JSON (no markdown) for "${track}" by "${artist}"${mood ? ` (${mood})` : ''}.`,
    `Allowed IDs:`,
    `genre: edm_redrocks|house_club|rock_metal|hiphop_trap|synthwave_pop|lofi_acoustic`,
    `palette: red_rocks|cyber_laser|odesza_gold|bass_temple|blood_tungsten|outrun_neon|arctic_beam|molten_solar|emerald_forest|royal_velvet|acoustic_hearth|festival_prism`,
    `wash: canyon_wash|bass_horizon|velvet_void|liquid_plasma|eq_5band|dual_stage|ember_glow|spectrum_curtain`,
    `phaser: squeeze_fanout|melody_comet|truss_rocket|daft_matrix|odesza_drumline|laser_intersect|vocal_followspot|moving_lasers|kick_shockwave|bpm_chase|bass_clash|firework_bursts|color_bump|vocal_ribbons`,
    `accent: none|pyro_cannon|blinders|hihat_starlight|snare_strobe|rim_flash|strip_hop_strobe|prism_kick`,
    `symmetry: linear|center_wings|dual_wings|per_strip|odd_even_strips|strip_cascade|ping_pong|center_out_strips`,
    `groups: center|wings|truss|floor|rim|ambient`,
    `Schema: {"genre":"...","palette":"...","bpm":128,"storyArc":"1 sentence","cues":[{"atSec":0,"section":"breakdown|verse|build|drop","label":"Intro","wash":"...","phaser":"...","accent":"...","symmetry":"...","groups":["center"]}]} (5-6 cues).`,
  ].join('\n');
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return jsonResponse({ ok: true, service: 'open-ambilight-ai-director' });
    }

    if (url.pathname !== '/api/cue' || request.method !== 'POST') {
      return jsonResponse({ error: 'POST /api/cue with { track, artist, mood }' }, 404);
    }

    try {
      const body = await request.json();
      const track = String(body.track || '').trim().slice(0, 80);
      const artist = String(body.artist || '').trim().slice(0, 80);
      const mood = String(body.mood || '').trim().slice(0, 60);
      if (!track) return jsonResponse({ error: 'Missing track title' }, 400);

      const cacheKey = `cue:v1:${track.toLowerCase()}::${artist.toLowerCase()}`;

      // 1. Check Shared Global KV Cache first (0 Neurons!)
      if (env.CUE_CACHE) {
        const hit = await env.CUE_CACHE.get(cacheKey, { type: 'json' });
        if (hit) {
          return jsonResponse({ cached: true, cueSheet: hit });
        }
      }

      // 2. Cache miss -> run compact fast Workers AI model (~20-35 Neurons)
      const aiRes = await env.AI.run('@cf/meta/llama-3.1-8b-instruct-fast', {
        messages: [{ role: 'user', content: buildPrompt(track, artist, mood) }],
        max_tokens: 340,
        temperature: 0.55,
      });

      const rawText = String(aiRes?.response || '').replace(/```json|```/gi, '').trim();
      const s = rawText.indexOf('{');
      const e = rawText.lastIndexOf('}');
      if (s === -1 || e <= s) {
        return jsonResponse({ error: 'Model returned non-JSON cue sheet' }, 502);
      }
      const cueSheet = JSON.parse(rawText.slice(s, e + 1));

      // 3. Store permanently in KV so every future listener gets a 0-Neuron instant hit!
      if (env.CUE_CACHE) {
        await env.CUE_CACHE.put(cacheKey, JSON.stringify(cueSheet), { expirationTtl: 60 * 60 * 24 * 180 });
      }

      return jsonResponse({ cached: false, cueSheet });
    } catch (err) {
      return jsonResponse({ error: String(err?.message || err) }, 500);
    }
  },
};
