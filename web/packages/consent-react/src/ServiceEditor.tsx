// Declarative service editing; this component never loads a provider resource.
import { FormTable, FormTableRow } from "@rcooler/react-admin";
import type { Service, StorageDeclaration } from "@rcooler/consent";
import { noRestrictions } from "@rcooler/consent";

interface Props {
  service: Service;
  onChange: (service: Service) => void;
  onRemove: () => void;
  disabled: boolean;
  t: (text: string) => string;
}

export function ServiceEditor({ service, onChange, onRemove, disabled, t }: Props) {
  const field = (
    key: "id" | "name" | "description" | "provider" | "policy_url" | "destination",
    label: string,
    maxLength: number,
  ) => (
    <FormTableRow label={t(label)}>
      {(control) => (
        <input
          {...control}
          className="form-control"
          value={service[key] ?? ""}
          maxLength={maxLength}
          onChange={(event) => onChange({ ...service, [key]: event.target.value })}
          disabled={disabled}
          required={key !== "destination"}
        />
      )}
    </FormTableRow>
  );
  const updateStorage = (index: number, value: StorageDeclaration) =>
    onChange({
      ...service,
      storage: service.storage.map((entry, position) => (position === index ? value : entry)),
    });
  return (
    <fieldset disabled={disabled} className="rc-card">
      <legend>{service.name || t("Service name")}</legend>
      <FormTable>
        {field("id", "Service ID", 63)}
        {field("name", "Service name", 120)}
        {field("description", "Purpose", 4000)}
        {field("provider", "Provider", 200)}
        <FormTableRow label={t("Category")}>
          {(control) => (
            <select
              {...control}
              className="form-select"
              value={service.category}
              onChange={(event) =>
                onChange({ ...service, category: event.target.value as Service["category"] })
              }
            >
              <option value="necessary">{t("Necessary")}</option>
              <option value="preferences">{t("Preferences")}</option>
              <option value="analytics">{t("Analytics")}</option>
              <option value="marketing">{t("Marketing")}</option>
            </select>
          )}
        </FormTableRow>
        <FormTableRow label={t("Integration")}>
          {(control) => (
            <select
              {...control}
              className="form-select"
              value={service.kind}
              onChange={(event) =>
                onChange({ ...service, kind: event.target.value as Service["kind"] })
              }
            >
              <option value="iframe">{t("Embedded content")}</option>
              <option value="script">{t("Script")}</option>
              <option value="custom">{t("Application integration")}</option>
            </select>
          )}
        </FormTableRow>
        {field("destination", "Destination URL", 2048)}
        {field("policy_url", "Provider policy URL", 2048)}
      </FormTable>
      <fieldset>
        <legend>{t("Data uses")}</legend>
        <p>{t("Unknown data uses are blocked when privacy restrictions apply.")}</p>
        <label>
          <input
            type="checkbox"
            checked={service.processing !== undefined}
            onChange={(event) => {
              if (event.target.checked) onChange({ ...service, processing: noRestrictions() });
              else {
                const { processing: _processing, ...rest } = service;
                onChange(rest);
              }
            }}
          />{" "}
          {t("Data uses reviewed")}
        </label>
        {service.processing &&
          (
            [
              ["sale", "Sale of personal information"],
              ["sharing", "Sharing"],
              ["targeted_advertising", "Targeted advertising"],
              ["sensitive_data", "Sensitive data"],
            ] as const
          ).map(([key, label]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={service.processing?.[key] ?? false}
                onChange={(event) => {
                  if (service.processing)
                    onChange({
                      ...service,
                      processing: { ...service.processing, [key]: event.target.checked },
                    });
                }}
              />{" "}
              {t(label)}
            </label>
          ))}
      </fieldset>
      <fieldset>
        <legend>{t("Browser storage")}</legend>
        {service.storage.map((entry, index) => (
          <div key={index}>
            <FormTable>
              <FormTableRow label={t("Storage name")}>
                {(control) => (
                  <input
                    {...control}
                    className="form-control"
                    value={entry.name}
                    maxLength={128}
                    required
                    onChange={(event) =>
                      updateStorage(index, { ...entry, name: event.target.value })
                    }
                  />
                )}
              </FormTableRow>
              <FormTableRow label={t("Storage type")}>
                {(control) => (
                  <select
                    {...control}
                    className="form-select"
                    value={entry.type}
                    onChange={(event) =>
                      updateStorage(
                        index,
                        event.target.value === "localStorage"
                          ? { name: entry.name, type: "localStorage" }
                          : { name: entry.name, type: "cookie", path: "/" },
                      )
                    }
                  >
                    <option value="cookie">Cookie</option>
                    <option value="localStorage">localStorage</option>
                  </select>
                )}
              </FormTableRow>
              {entry.type === "cookie" && (
                <>
                  <FormTableRow label={t("Cookie domain")}>
                    {(control) => (
                      <input
                        {...control}
                        className="form-control"
                        value={entry.domain ?? ""}
                        maxLength={253}
                        onChange={(event) =>
                          updateStorage(index, { ...entry, domain: event.target.value })
                        }
                      />
                    )}
                  </FormTableRow>
                  <FormTableRow label={t("Cookie path")}>
                    {(control) => (
                      <input
                        {...control}
                        className="form-control"
                        value={entry.path ?? "/"}
                        maxLength={512}
                        onChange={(event) =>
                          updateStorage(index, { ...entry, path: event.target.value })
                        }
                      />
                    )}
                  </FormTableRow>
                </>
              )}
            </FormTable>
            <button
              type="button"
              className="rc-button"
              onClick={() =>
                onChange({
                  ...service,
                  storage: service.storage.filter((_, position) => position !== index),
                })
              }
            >
              {t("Remove storage item")}
            </button>
          </div>
        ))}
        <button
          type="button"
          className="rc-button"
          disabled={service.storage.length >= 32}
          onClick={() =>
            onChange({
              ...service,
              storage: [...service.storage, { name: "", type: "cookie", path: "/" }],
            })
          }
        >
          {t("Add storage item")}
        </button>
      </fieldset>
      <button type="button" className="rc-button" onClick={onRemove}>
        {t("Remove service")}
      </button>
    </fieldset>
  );
}
