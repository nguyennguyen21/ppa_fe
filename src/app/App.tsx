
import { Suspense } from "react";
import { Navigate, useRoutes, type RouteObject } from "react-router-dom";

import { fallbackRoutes } from "../router/fallback/fallback";
import { publicRoutes } from "../router/public/public";
import { privateRoutes } from "../router/private/private";

import PublicLayout from "../shared/Components/layouts/PublicLayout";
import PrivateLayout from "../shared/Components/layouts/PrivateLayout";
import SharedLayout from "../shared/Components/layouts/SharedLayout";
import Seo from "../shared/Components/Seo";
import RouteSkeleton from "../shared/Components/UI/feedback/RouteSkeleton";

function App() {
  const allRoutes: RouteObject[] = [
    { path: "/", element: <Navigate to="/upload" replace /> },
    {
      element: <PublicLayout />,
      children: publicRoutes.map((route) => ({
        path: route.path,
        element: route.element,
      })),
    },
    {
      element: <PrivateLayout />,
      children: privateRoutes.map((route) => ({
        path: route.path,
        element: route.element,
      })),
    },
    {
      element: <SharedLayout />,
      children: fallbackRoutes.map((route) => ({
        path: route.path,
        element: route.element,
      })),
    },
  ];

  const element = useRoutes(allRoutes);

  return (
    <>
      <Seo />
      {/* Skeleton chỉ hiện khi chunk lazy thực sự chưa tải xong. */}
      <Suspense fallback={<RouteSkeleton />}>{element}</Suspense>
    </>
  );
}

export default App;
