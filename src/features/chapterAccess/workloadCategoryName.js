// The database's rule for a workload category's name (private.validate_unit_settings).
export const CATEGORY_NAME_LIMIT = 80;

export function categoryNameProblem(label) {
  // The database's btrim removes spaces, and its limit counts characters.
  const name = label.replace(/^ +| +$/g, "");
  if (!name) return "unitSettings.categoryRequired";
  if (/[<>\p{Cc}]/u.test(label)) return "unitSettings.categoryInvalidCharacters";
  if ([...name].length > CATEGORY_NAME_LIMIT) return "unitSettings.categoryTooLong";
  return null;
}
