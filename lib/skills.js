'use strict';
// Skill extraction, AI-ready conversational discovery, and career recommendation over the skill-occupation graph.
// Deterministic keyword & rule-based extraction runs in demo mode; an external LLM/BHASHINI adapter can replace extractStructuredSkills.

function loadGraph(graph) {
  const skillById = new Map(graph.skills.map(s => [s.id, s]));
  const patterns = graph.skills.map(s => ({
    id: s.id,
    re: new RegExp('(^|\\s|[.,;!?])(' + s.keywords.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')($|\\s|[.,;!?])', 'i')
  }));
  return { graph, skillById, patterns };
}

// Free text (a voice transcript, or a list of skills/interests) -> skill ids.
function extractSkills(g, text) {
  const t = String(text || '');
  const found = [];
  for (const p of g.patterns) if (p.re.test(t)) found.push(p.id);
  // Also accept exact labels, e.g. a skill already saved as "Bookkeeping".
  for (const s of g.graph.skills) if (t.toLowerCase().includes(s.label.toLowerCase()) && !found.includes(s.id)) found.push(s.id);
  return found;
}

function findEvidenceSnippet(text, keywords, label) {
  const sentences = String(text || '').split(/[.!?\n]+/).map(s => s.trim()).filter(Boolean);
  const terms = [...keywords, label.toLowerCase()];
  for (const sent of sentences) {
    const lower = sent.toLowerCase();
    if (terms.some(k => lower.includes(k.toLowerCase()))) return sent.slice(0, 140);
  }
  return String(text || '').trim().slice(0, 140);
}

function estimateProficiency(text, answers = {}) {
  const combined = `${text || ''} ${answers.frequency || ''} ${answers.experience || ''} ${answers.proficiency || ''}`.toLowerCase();
  if (/every day|daily|years|always|teach others|for neighbours|customers|regularly|strong|expert/.test(combined)) {
    return { proficiency: 'Strong', confidence: 0.9 };
  }
  if (/sometimes|week|months|often|helped|repaired|family|shop|intermediate/.test(combined)) {
    return { proficiency: 'Intermediate', confidence: 0.82 };
  }
  return { proficiency: 'Beginner', confidence: 0.72 };
}

function buildFollowUps(foundIds, answers = {}) {
  const questions = [];
  if (!answers.frequency) {
    questions.push({
      id: 'frequency',
      prompt: 'How often do you do this activity? (Every day, a few times a week, or once in a while?)'
    });
  }
  if (!answers.experience) {
    questions.push({
      id: 'experience',
      prompt: 'Have you helped family, neighbours, or customers with this, or mostly practised on your own?'
    });
  }
  if (!answers.interest) {
    questions.push({
      id: 'interest',
      prompt: 'Would you like to learn more and turn this into a job or small business?'
    });
  }
  if (foundIds.length === 0) {
    questions.unshift({
      id: 'daily',
      prompt: 'Tell us about one task people at home or in your village ask you for help with (for example: phone help, accounts, stitching, wiring, farming, or teaching).'
    });
  }
  return questions;
}

/**
 * Modular skill discovery interface.
 * When DHAARI_LLM_API_KEY is not configured, runs deterministic demonstration mode.
 */
function discoverSkills(g, { text = '', answers = {}, language = 'English' } = {}) {
  const combinedText = [text, answers.daily, answers.experience, answers.frequency, answers.interest].filter(Boolean).join('. ');
  const ids = extractSkills(g, combinedText);
  const { proficiency, confidence } = estimateProficiency(combinedText, answers);

  const candidates = ids.map(id => {
    const skill = g.skillById.get(id);
    return {
      id: skill.id,
      label: skill.label,
      explanation: skill.description || `Recognised from your description of ${skill.label.toLowerCase()}.`,
      evidence: findEvidenceSnippet(combinedText, skill.keywords, skill.label),
      proficiency,
      confidence,
      confirmed: false
    };
  });

  const externalConfigured = !!(process.env.DHAARI_LLM_API_KEY && process.env.DHAARI_LLM_ENDPOINT);
  return {
    providerMode: externalConfigured ? 'external-llm-configured' : 'demo-keyword-rule-engine',
    demoNotice: externalConfigured
      ? null
      : 'Demonstration AI mode: skills are extracted locally using transparent keyword and follow-up rules. Connect an LLM/BHASHINI API key in environment variables for live AI extraction.',
    language,
    candidates,
    followUpQuestions: buildFollowUps(ids, answers)
  };
}

function recommend(g, profile, limit = 6) {
  const confirmedLabels = Array.isArray(profile.confirmedSkills)
    ? profile.confirmedSkills.filter(s => s.confirmed !== false).map(s => s.label)
    : [];
  const text = [...(profile.skills || []), ...confirmedLabels, ...(profile.interests || [])].join(', ');
  const have = new Set(extractSkills(g, text));
  return g.graph.occupations
    .map(o => {
      const matched = o.skills.filter(id => have.has(id));
      return { o, matched, score: matched.length / o.skills.length + matched.length * 0.1 };
    })
    .filter(x => x.matched.length > 0)
    .sort((a, b) => b.score - a.score || a.o.code.localeCompare(b.o.code))
    .slice(0, limit)
    .map(({ o, matched }) => ({
      code: o.code,
      title: o.title,
      description: o.description || '',
      requiredSkills: o.skills.map(id => g.skillById.get(id).label),
      matchedSkills: matched.map(id => g.skillById.get(id).label),
      missingSkills: o.skills.filter(id => !have.has(id)).map(id => g.skillById.get(id).label),
      qualifications: o.qualifications || [],
      localOpportunities: o.localOpportunities || [],
      nextSteps: o.nextSteps,
      learningPathway: o.learningPathway || null,
      reason: `Uses your ${matched.map(id => g.skillById.get(id).label.toLowerCase()).join(' and ')}`
    }));
}

module.exports = { loadGraph, extractSkills, discoverSkills, recommend };
