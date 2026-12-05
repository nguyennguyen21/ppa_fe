
import type { ChangeEvent } from "react";

interface SwitchButtonProps {
  checked?: boolean;
  defaultChecked?: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}

const SwitchButton = ({
  checked,
  defaultChecked = false,
  onChange,
  disabled = false,
  className = "",
  ariaLabel = "Bật hoặc tắt",
}: SwitchButtonProps) => {
  const isControlled = checked !== undefined;

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange?.(event.target.checked);
  };

  return (
    <label
      className={[
        "group flex h-[35px] w-[35px] items-center justify-center",
        "overflow-hidden rounded-md",
        "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-stone-900",
        "dark:has-[:focus-visible]:outline-stone-100",
        disabled
          ? "cursor-not-allowed opacity-50"
          : "cursor-pointer",
        className,
      ].join(" ")}
    >
      <input
        type="checkbox"
        className="sr-only"
        checked={isControlled ? checked : undefined}
        defaultChecked={!isControlled ? defaultChecked : undefined}
        onChange={handleChange}
        disabled={disabled}
        aria-label={ariaLabel}
      />

      <span className="pointer-events-none flex h-[35px] w-[35px] flex-col items-center justify-center gap-[4px]">
        <span
          className={[
            "block h-[2px] w-[18px] rounded-full bg-current text-stone-900 dark:text-stone-100",
            "transition-transform duration-200 ease-in-out",
            "group-has-[:checked]:translate-y-[6px] group-has-[:checked]:rotate-45",
          ].join(" ")}
        />
        <span
          className={[
            "block h-[2px] w-[18px] rounded-full bg-current text-stone-900 dark:text-stone-100",
            "transition-opacity duration-200 ease-in-out",
            "group-has-[:checked]:opacity-0",
          ].join(" ")}
        />
        <span
          className={[
            "block h-[2px] w-[18px] rounded-full bg-current text-stone-900 dark:text-stone-100",
            "transition-transform duration-200 ease-in-out",
            "group-has-[:checked]:-translate-y-[6px] group-has-[:checked]:-rotate-45",
          ].join(" ")}
        />
      </span>
    </label>
  );
};

export default SwitchButton;
