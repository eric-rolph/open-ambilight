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
  const cueRange = compactness === 'compact' ? '4 cues' : compactness === 'rich' ? '6-7 cues' : '5-6 cues';
  const lines = [
    `You are a Red Rocks concert lighting designer. Return ONLY minified single-line valid JSON (no newlines, no markdown) for "${track}" by "${artist}"${mood ? ` (${mood})` : ''}.`,
  ];
  if (directive) {
    lines.push(`Director Style Directive: ${directive}`);
  }
  lines.push(
    `Allowed IDs:`,
    `genre: edm_redrocks|house_club|rock_metal|hiphop_trap|synthwave_pop|lofi_acoustic`,
    `palette: red_rocks|cyber_laser|odesza_gold|bass_temple|blood_tungsten|outrun_neon|arctic_beam|molten_solar|emerald_forest|royal_velvet|acoustic_hearth|festival_prism`,
    `wash: canyon_wash|bass_horizon|velvet_void|liquid_plasma|eq_5band|dual_stage|ember_glow|spectrum_curtain`,
    `phaser: squeeze_fanout|melody_comet|truss_rocket|daft_matrix|odesza_drumline|laser_intersect|vocal_followspot|moving_lasers|kick_shockwave|bpm_chase|bass_clash|firework_bursts|color_bump|vocal_ribbons`,
    `accent: none|pyro_cannon|blinders|hihat_starlight|snare_strobe|rim_flash|strip_hop_strobe|prism_kick`,
    `symmetry: linear|center_wings|dual_wings|per_strip|odd_even_strips|strip_cascade|ping_pong|center_out_strips`,
    `groups: center|wings|truss|floor|rim|ambient`,
    `Schema: {"genre":"...","palette":"...","bpm":128,"storyArc":"1 sentence","cues":[{"atSec":0,"section":"breakdown|verse|build|drop","label":"Intro","wash":"...","phaser":"...","accent":"...","symmetry":"...","groups":["center"]}]} (${cueRange}).`
  );
  return lines.join('\n');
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

    if (url.pathname !== '/api/cue' || request.method !== 'POST') {
      return jsonResponse({ error: 'POST /api/cue with { track, artist, mood?, directive?, compactness?, model?, customPrompt? }' }, 404);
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
      const cacheKey = `cue:v2:${track.toLowerCase()}::${artist.toLowerCase()}::${styleHash}`;

      // 1. Check Shared Global KV Cache first (0 Neurons!)
      if (env.CUE_CACHE && !forceRefresh && !customPrompt) {
        const hit = await env.CUE_CACHE.get(cacheKey, { type: 'json' });
        if (hit) {
          return jsonResponse({ cached: true, model: requestedModel, cueSheet: hit });
        }
      }

      // 2. Cache miss -> run compact fast Workers AI model with native JSON mode
      const maxTokens = compactness === 'compact' ? 480 : compactness === 'rich' ? 880 : 680;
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
      let cueSheet;
      if (rawVal && typeof rawVal === 'object') {
        cueSheet = rawVal;
      } else {
        const rawText = String(rawVal || '').replace(/```json|```/gi, '').trim();
        const s = rawText.indexOf('{');
        const e = rawText.lastIndexOf('}');
        if (s === -1 || e <= s) {
          return jsonResponse({ error: 'Model returned non-JSON cue sheet' }, 502);
        }
        cueSheet = JSON.parse(rawText.slice(s, e + 1));
      }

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
