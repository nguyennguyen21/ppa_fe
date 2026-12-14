// ClustersCard.tsx
import React from "react";
import { FaChevronRight, FaInfoCircle  } from "react-icons/fa";

interface ClusterItem {
  id: string;
  count: number;
  label?: string;
}

interface ClustersCardProps {
  // Text content
  title?: string;
  description?: string;
  submissionsLabel?: string;
  viewAllText?: string;
  
  // Data
  clusters?: ClusterItem[];
  
  // Colors
  cardBgColor?: string;
  titleColor?: string;
  descriptionColor?: string;
  submissionsLabelColor?: string;
  clusterBgColor?: string;
  clusterTextColor?: string;
  linkColor?: string;
  iconColor?: string;
  
  // Display options
  showInfoIcon?: boolean;
  showViewAll?: boolean;
  maxDisplayClusters?: number;
  
  // Callbacks
  onViewAllClick?: () => void;
  onClusterClick?: (cluster: ClusterItem) => void;
}

const ClustersCard: React.FC<ClustersCardProps> = ({
  title = "Cụm bài nộp",
  description = "Gom các bài nộp có liên hệ thành từng nhóm để dễ rà soát.",
  submissionsLabel = "Bài nộp",
  viewAllText = "Xem tất cả cụm",
  clusters = [
    { id: "1", count: 0 },
    { id: "2", count: 0 },
  ],
  cardBgColor = "bg-white",
  titleColor = "text-stone-900",
  descriptionColor = "text-stone-600",
  submissionsLabelColor = "text-stone-700",
  clusterBgColor = "bg-amber-500",
  clusterTextColor = "text-white",
  linkColor = "text-stone-700",
  iconColor = "text-stone-600",
  showInfoIcon = true,
  showViewAll = true,
  maxDisplayClusters = 10,
  onViewAllClick,
  onClusterClick,
}) => {
  const displayClusters = clusters.slice(0, maxDisplayClusters);
  const hasMore = clusters.length > maxDisplayClusters;

  return (
    <div className={`${cardBgColor} rounded-lg shadow-sm border border-stone-200 p-6`}>
      {/* Header */}
      <div className="mb-4">
        <div className="flex items-center gap-2 mb-2">
          <h2 className={`text-xl font-semibold ${titleColor}`}>
            {title}
          </h2>
          {showInfoIcon && (
            <FaInfoCircle 
              className={`w-5 h-5 ${iconColor} cursor-help hover:text-stone-900 transition-colors`} 
              title="Thông tin về các cụm"
            />
          )}
        </div>
        <p className={`text-sm ${descriptionColor}`}>
          {description}
        </p>
      </div>

      {/* Submissions Label */}
      <div className={`text-sm font-semibold ${submissionsLabelColor} mb-3`}>
        {submissionsLabel}
      </div>

      {/* Clusters Badges */}
      <div className="flex flex-wrap gap-2.5 mb-4">
        {displayClusters.map((cluster, index) => (
          <button
            key={cluster.id}
            onClick={() => onClusterClick?.(cluster)}
            className={`${clusterBgColor} ${clusterTextColor} h-9 w-9 rounded-full flex items-center justify-center text-sm font-semibold shadow-sm ring-1 ring-black/5 transition-all duration-200 hover:scale-110 hover:shadow-md cursor-pointer`}
            title={cluster.label || `Cụm ${index + 1}`}
          >
            {cluster.count}
          </button>
        ))}
        {hasMore && (
          <span className={`text-sm ${descriptionColor} self-center px-2`}>
            +{clusters.length - maxDisplayClusters} cụm khác
          </span>
        )}
      </div>

      {/* View All Link */}
      {showViewAll && (
        <button
          onClick={onViewAllClick}
          className={`flex min-h-9 items-center justify-center gap-1 py-2 text-sm font-medium ${linkColor} hover:opacity-80 transition-opacity w-full mt-2`}
        >
          {viewAllText}
          <FaChevronRight className="w-4 h-4" />
        </button>
      )}
    </div>
  );
};

export default ClustersCard;