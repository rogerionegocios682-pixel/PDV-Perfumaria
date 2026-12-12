import React from 'react';
import { ShieldCheck, RotateCcw } from 'lucide-react';
import type { UserRole } from '../../types';
import {
  PERMISSION_MODULES,
  PermissionOverrides,
  effectivePermission,
  permissionState,
  roleLabel,
  sanitizeOverrides,
  suggestedDiscountLimit,
} from '../../services/permissions';

interface Props {
  role: UserRole;
  overrides: PermissionOverrides;
  discountLimitPercent: number | null;
  disabled?: boolean;
  onChange: (overrides: PermissionOverrides, discountLimitPercent: number | null) => void;
}

const STATE_BADGE: Record<string, { text: string; cls: string }> = {
  perfil: { text: 'Permitido pelo perfil', cls: 'bg-stone-100 text-stone-600 border-stone-200' },
  liberado: { text: 'Liberado individualmente', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  bloqueado: { text: 'Bloqueado individualmente', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  'sem-acesso': { text: 'Sem acesso pelo perfil', cls: 'bg-stone-50 text-stone-400 border-stone-200' },
  critica: { text: 'Só administrador', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
};

export const PermissionsEditor: React.FC<Props> = ({ role, overrides, discountLimitPercent, disabled, onChange }) => {
  const subject = { role, customPermissions: overrides, discountLimitPercent };
  const discountAllowed = effectivePermission(subject, 'pdv.discount');

  const toggle = (key: string, checked: boolean) => {
    const next = sanitizeOverrides(role, { ...overrides, [key]: checked });
    // sanitize remove o que iguala o perfil; se o admin desmarcou algo do
    // perfil, o bloqueio precisa ficar gravado:
    const defaultsHas = effectivePermission({ role, customPermissions: {} }, key);
    if (checked !== defaultsHas) next[key] = checked;
    onChange(next, discountLimitPercent);
  };

  const restoreDefaults = () => onChange({}, suggestedDiscountLimit(role));

  return (
    <div className="border border-stone-200 rounded-2xl p-4 space-y-4 bg-stone-50/50">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center space-x-2">
          <ShieldCheck className="w-4 h-4 text-stone-700" />
          <span className="font-bold text-stone-900 text-xs uppercase tracking-wider">Permissões Personalizadas</span>
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={restoreDefaults}
          className="flex items-center space-x-1 px-2.5 py-1.5 rounded-lg bg-white border border-stone-200 text-stone-700 hover:bg-stone-100 disabled:opacity-40 text-[11px] font-medium"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Restaurar padrão do perfil</span>
        </button>
      </div>
      <p className="text-[11px] text-stone-500 leading-relaxed">
        Perfil principal: <strong className="text-stone-700">{roleLabel(role)}</strong>. Ative para liberar
        individualmente ou desative para bloquear — o bloqueio individual prevalece sobre o perfil.
        Permissões administrativas críticas só valem para Administrador.
      </p>

      <div className="flex items-end gap-3 flex-wrap bg-white border border-stone-200/80 rounded-xl p-3">
        <div>
          <label className="block font-medium text-stone-700 mb-1">Limite máximo de desconto (%)</label>
          <input
            type="number"
            min={0}
            max={100}
            step="0.5"
            disabled={disabled || role === 'ADMIN' || !discountAllowed}
            value={role === 'ADMIN' || discountLimitPercent === null ? '' : discountLimitPercent}
            placeholder={role === 'ADMIN' ? 'Sem limite' : 'Sem limite'}
            onChange={(e) => {
              const v = e.target.value === '' ? null : Math.max(0, Math.min(100, Number(e.target.value)));
              onChange(overrides, v);
            }}
            className="w-36 px-3 py-2 bg-stone-50/60 border border-stone-200/80 rounded-xl focus:outline-none focus:ring-1 focus:ring-amber-500 disabled:opacity-50"
          />
        </div>
        <p className="text-[11px] text-stone-500 pb-2">
          {role === 'ADMIN'
            ? 'Administrador sem limite individual (vale a regra global da loja, se houver).'
            : !discountAllowed
              ? 'Desconto bloqueado para este usuário (limite efetivo 0%).'
              : discountLimitPercent === null
                ? 'Em branco = sem limite individual. Ex.: 5 ou 10 para limitar; 0 bloqueia.'
                : `Pode conceder até ${discountLimitPercent}% de desconto por venda.`}
        </p>
      </div>

      {PERMISSION_MODULES.map((mod) => (
        <div key={mod.id} className="bg-white border border-stone-200/80 rounded-xl p-3">
          <div className="font-bold text-stone-800 text-[11px] uppercase tracking-wider mb-2">{mod.label}</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
            {mod.permissions.map((perm) => {
              const state = permissionState(subject, perm.key);
              const badge = STATE_BADGE[state];
              const checked = effectivePermission(subject, perm.key);
              const locked = disabled || state === 'critica';
              return (
                <label
                  key={perm.key}
                  className={`flex items-center justify-between gap-2 py-1 ${locked ? 'opacity-60' : 'cursor-pointer'}`}
                  title={perm.prepared ? 'Módulo ainda não existe no sistema: permissão preparada para quando existir.' : undefined}
                >
                  <span className="flex items-center space-x-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={locked}
                      onChange={(e) => toggle(perm.key, e.target.checked)}
                      className="rounded text-stone-900 focus:ring-stone-500 shrink-0"
                    />
                    <span className="text-stone-700 truncate">
                      {perm.label}
                      {perm.prepared && <span className="text-stone-400"> (preparada)</span>}
                    </span>
                  </span>
                  <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium border whitespace-nowrap ${badge.cls}`}>
                    {badge.text}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
};
