import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('inline detail panels keep native keyboard toggles and start closed', () => {
  for (const [file, detailClass] of [
    ['ActionPlan', 'thinking-block'],
    ['ChatInterface', 'thinking-block'],
    ['BodyAnalysis', 'body-quality-disclosure'],
    ['ClothingFit', 'clothing-original-disclosure'],
  ]) {
    const markup = source('./' + file + '.jsx').match(/<details\b[^>]*>\s*<summary\b[^>]*>/)?.[0];
    assert.ok(markup?.includes(detailClass), file);
    assert.doesNotMatch(markup, /\b(?:open|onClick|role|tabIndex)=?/, file);
  }
});

test('inline content uses a shared inset, clear disclosure state and no blur layer', () => {
  const css = source('./Disclosure.css');
  assert.match(source('../main.jsx'), /import ['"]\.\/components\/Disclosure\.css['"]/);
  assert.match(css, /calc\(var\(--radius-lg\) - var\(--segment-inset\)\)/);
  assert.match(css, /\[open\] > summary::after/);
  assert.match(css, /\[aria-expanded="true"\]::after/);
  assert.match(css, /prefers-reduced-motion: no-preference/);
  assert.match(css, /overflow-wrap: anywhere/);
  assert.doesNotMatch(css, /backdrop-filter|blur\(/);
});

test('button-controlled inline lists report expansion and always have a matching target', () => {
  const expense = source('./ExpenseSheet.jsx');
  assert.match(expense, /aria-controls=\{dismissedListId\}\s+aria-expanded=\{dismissedExpanded\}/);
  assert.match(expense, /id=\{dismissedListId\}[^>]*hidden=\{!dismissedExpanded\}/);
  assert.match(expense, /dismissedExpanded && dismissedPurchaseItems\.map/);
  const plots = source('./Plots.jsx');
  assert.match(plots, /aria-controls=\{warningListId\}\s+aria-expanded=\{warningExpanded\}/);
  assert.match(plots, /id=\{warningListId\}[^>]*>[\s\S]*?visibleWarnings\.map/);
  assert.match(plots, /warnings\.length > 2 \? \(\s*<button/);
});
