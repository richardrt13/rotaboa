import test from 'node:test';
import assert from 'node:assert/strict';
import { filtrarSugestoesRelevantes } from '../src/lib/searchTerms.ts';

test('falls back to matching non-numeric street terms when house number is not indexed', () => {
  const sugestoes = [
    {
      titulo: 'Estrada do Barro Vermelho',
      nome: 'Estrada do Barro Vermelho, Rio de Janeiro, Brasil',
      contexto: 'Rio de Janeiro, Brasil',
    },
    {
      titulo: 'Avenida Atlântica',
      nome: 'Avenida Atlântica, Rio de Janeiro, Brasil',
      contexto: 'Copacabana, Rio de Janeiro, Brasil',
    },
  ];
  const result = filtrarSugestoesRelevantes('Estrada Do Barro vermelho, 484', sugestoes);
  assert.equal(result.length, 1);
  assert.equal(result[0].titulo, 'Estrada do Barro Vermelho');
});

test('prefers exact house number match when present and still rejects unrelated queries', () => {
  const sugestoes = [
    {
      titulo: 'Rua das Flores, 484',
      nome: 'Rua das Flores, 484, Curitiba, Brasil',
      contexto: 'Curitiba, Brasil',
    },
    {
      titulo: 'Rua das Flores',
      nome: 'Rua das Flores, Curitiba, Brasil',
      contexto: 'Curitiba, Brasil',
    },
  ];
  assert.equal(filtrarSugestoesRelevantes('Rua das Flores, 484', sugestoes).length, 1);
  assert.equal(filtrarSugestoesRelevantes('Rua das Flores, 484', sugestoes)[0].titulo, 'Rua das Flores, 484');
  assert.equal(filtrarSugestoesRelevantes('Hotel XYZ Inexistente', sugestoes).length, 0);
});
