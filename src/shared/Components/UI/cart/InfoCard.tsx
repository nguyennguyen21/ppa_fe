// InfoCard.tsx
import React from "react";
// Import icon mặc định từ react-icons (có thể đổi sang bộ icon khác như hi, md, bs...)
import { FaChartLine, FaInfoCircle } from "react-icons/fa"; 

interface InfoCardProps {
  title?: string;
  value?: string | number;
  valueSuffix?: string;
  linkText?: string;
  // Chấp nhận bất kỳ ReactNode nào (bao gồm component từ react-icons)
  icon?: React.ReactNode; 
  description?: string;

  // Màu sắc tùy chỉnh
  titleColor?: string;
  valueColor?: string;
  linkColor?: string;
  descriptionColor?: string;
  iconBgColor?: string;
  iconColor?: string;
  cardBgColor?: string;

  // Tùy chọn hiển thị
  showInfoIcon?: boolean;
  showLink?: boolean;
  showDescription?: boolean;
  onLinkClick?: () => void;
  onCardClick?: () => void;

  // Kích thước
  size?: "sm" | "md" | "lg";
}

const InfoCard: React.FC<InfoCardProps> = ({
  title = "Highest similarity",
  value = "97",
  valueSuffix = "%",
  linkText = "View submissions",
  icon,
  description,
  titleColor = "text-stone-900",
  valueColor = "text-stone-900",
  linkColor = "text-stone-700 underline",
  descriptionColor = "text-stone-600",
  iconBgColor = "bg-stone-100",
  iconColor = "text-stone-700",
  cardBgColor = "bg-white",
  showInfoIcon = true,
  showLink = true,
  showDescription = false,
  onLinkClick,
  onCardClick,
  size = "md",
}) => {
  const sizeClasses = {
    sm: "w-full p-3",
    md: "w-full p-5",
    lg: "w-full p-6",
  };

  const iconSizeClasses = {
    sm: "w-10 h-10",
    md: "w-12 h-12",
    lg: "w-14 h-14",
  };

  const valueSizeClasses = {
    sm: "text-2xl",
    md: "text-3xl",
    lg: "text-4xl",
  };

  const iconSvgSizeClasses = {
    sm: "text-xl", // React-icons dùng text-size để scale tốt hơn w/h
    md: "text-2xl",
    lg: "text-3xl",
  };

  return (
    <div
      onClick={onCardClick}
      className={`${cardBgColor} ${sizeClasses[size]} min-w-0 rounded-xl border border-stone-200 shadow-sm flex items-start gap-4 transition-colors duration-150 hover:shadow-md hover:border-stone-300 ${
        onCardClick ? "cursor-pointer" : ""
      }`}
    >
      {/* Icon Area */}
      <div
        className={`${iconBgColor} ${iconSizeClasses[size]} rounded-lg flex items-center justify-center flex-shrink-0`}
      >
        {icon || (
          <FaChartLine className={`${iconColor} ${iconSvgSizeClasses[size]}`} />
        )}
      </div>

      {/* Content Area */}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        {/* Title Row */}
        <div className="flex items-start gap-2">
          <h2 className={`text-base font-semibold leading-snug ${titleColor}`} title={title}>
            {title}
          </h2>
          {showInfoIcon && (
            <FaInfoCircle
              className="mt-0.5 h-4 w-4 flex-shrink-0 cursor-help text-stone-500 transition-colors hover:text-stone-900"
              title={description ?? title}
              aria-label={description ?? title}
            />
          )}
        </div>

        {/* Description */}
        {showDescription && description && (
          <p className={`text-sm ${descriptionColor}`}>{description}</p>
        )}

        {/* Value */}
        <p className={`${valueSizeClasses[size]} font-bold tabular-nums tracking-tight ${valueColor}`}>
          {value}
          {valueSuffix && (
            <span className="text-lg font-medium ml-1">{valueSuffix}</span>
          )}
        </p>

        {/* Link */}
        {showLink && (
          <button
            onClick={(e) => {
              e.stopPropagation(); // Ngăn sự kiện click lan lên card
              onLinkClick?.();
            }}
            className={`text-sm font-medium ${linkColor} hover:opacity-80 transition-opacity bg-transparent border-none cursor-pointer text-left p-0`}
          >
            {linkText}
          </button>
        )}
      </div>
    </div>
  );
};

export default InfoCard;