import dayjs from "dayjs";
import { debounce } from "lodash";
import { Button } from "@flygeon/design-system";
import { Button as DeepButton } from "@flygeon/design-system/components/button";

export const when = dayjs().format();
export const later = debounce(() => 1, 100);
export const widgets = [Button, DeepButton];
