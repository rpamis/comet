import { asString, fields, record, type AgentRpc } from './agent-rpc.js';
import type { AgentConfigOption, AgentConfigValue, AgentTransportEvent } from './transport.js';

type Session = Record<string, unknown>;
type Option = AgentConfigOption & { legacy?: true };

function entries(options: unknown, legacy = false) {
  return fields(options).flatMap((group) => {
    const grouped = Array.isArray(group.options);
    return (grouped ? fields(group.options) : [group]).flatMap((row) => {
      const id = asString(legacy ? row.id : row.value);
      return id
        ? [
            {
              id,
              label: asString(row.name) ?? id,
              description: asString(row.description),
              group: grouped ? asString(group.name) : undefined,
            },
          ]
        : [];
    });
  });
}

// The dedicated model and reasoning controls own these two categories.
export function sessionOptions(session: Session): Option[] {
  const options: Option[] = [];
  for (const row of fields(session.configOptions)) {
    const id = asString(row.id);
    const category = asString(row.category);
    if (!id || category === 'model' || category === 'thought_level') continue;
    const common = {
      id,
      label: asString(row.name) ?? id,
      description: asString(row.description),
      category,
    };
    if (row.type === 'boolean' && typeof row.currentValue === 'boolean') {
      options.push({ ...common, currentValue: row.currentValue });
    } else if (row.type === 'select') {
      const currentValue = asString(row.currentValue);
      const values = entries(row.options);
      if (currentValue && values.length) options.push({ ...common, currentValue, options: values });
    }
  }
  const modes = record(session.modes);
  const currentValue = asString(modes.currentModeId);
  if (currentValue && !options.some((item) => item.category === 'mode' || item.id === 'mode')) {
    const values = entries(modes.availableModes, true);
    if (values.length)
      options.push({
        id: 'mode',
        label: 'Mode',
        category: 'mode',
        legacy: true,
        currentValue,
        options: values,
      });
  }
  return options;
}

function accepts(option: Option, value: AgentConfigValue['value']) {
  return option.options
    ? option.options.some((entry) => entry.id === value)
    : typeof value === 'boolean';
}

export function sessionConfiguration(
  rpc: AgentRpc,
  sessionId: string,
  initial: Session,
  emit: (event: AgentTransportEvent) => void,
) {
  let session = initial;
  let live = false;
  function publish() {
    const values = sessionOptions(session).map(({ id, currentValue, options, label }) => ({
      id,
      value: currentValue,
      label:
        options?.find((item) => item.id === currentValue)?.label ??
        (typeof currentValue === 'string' ? currentValue : label),
    }));
    if (live || values.length) emit({ type: 'session-config', values });
    live = true;
  }
  function update(params: Session) {
    if (params.sessionId !== sessionId) return;
    const change = record(params.update);
    if (change.sessionUpdate === 'config_option_update' && Array.isArray(change.configOptions)) {
      session = { ...session, configOptions: change.configOptions };
    } else if (change.sessionUpdate === 'current_mode_update' && asString(change.currentModeId)) {
      const currentModeId = asString(change.currentModeId)!;
      const mode = sessionOptions(session).find(
        (option) =>
          !option.legacy &&
          (option.category === 'mode' || option.id === 'mode') &&
          accepts(option, currentModeId),
      );
      session = {
        ...session,
        modes: { ...record(session.modes), currentModeId },
        ...(mode && {
          configOptions: fields(session.configOptions).map((row) =>
            row.id === mode.id ? { ...row, currentValue: currentModeId } : row,
          ),
        }),
      };
    } else return;
    if (live) publish();
  }
  async function setOption(configId: string, value: AgentConfigValue['value']) {
    let confirmed = false;
    await rpc.request(
      'session/set_config_option',
      {
        sessionId,
        configId,
        value,
        ...(typeof value === 'boolean' ? { type: 'boolean' } : {}),
      },
      undefined,
      (result) => {
        const { configOptions } = record(result);
        if (!Array.isArray(configOptions)) return;
        session = { ...session, configOptions };
        confirmed = true;
      },
    );
    return confirmed;
  }
  async function apply(values: readonly AgentConfigValue[]) {
    const offered = sessionOptions(session);
    if (
      !values.every(({ id, value }) =>
        offered.some((option) => option.id === id && accepts(option, value)),
      )
    )
      return false;
    for (const { id, value } of values) {
      const option = sessionOptions(session).find((row) => row.id === id);
      if (!option || !accepts(option, value)) return false;
      if (option.currentValue === value) continue;
      if (option.legacy) {
        const before = session.modes;
        await rpc.request('session/set_mode', { sessionId, modeId: value }, undefined, (result) => {
          const modeId = asString(record(result).currentModeId);
          // A legacy empty acknowledgement cannot invalidate an explicit mode update.
          if (modeId || session.modes === before)
            session = {
              ...session,
              modes: { ...record(session.modes), currentModeId: modeId ?? value },
            };
        });
      } else if (!(await setOption(id, value))) return false;
      if (!sessionOptions(session).some((row) => row.id === id && row.currentValue === value))
        return false;
    }
    const final = sessionOptions(session);
    return values.every(({ id, value }) =>
      final.some((option) => option.id === id && option.currentValue === value),
    );
  }
  return {
    apply,
    setOption,
    update,
    publish,
    get session() {
      return session;
    },
  };
}
