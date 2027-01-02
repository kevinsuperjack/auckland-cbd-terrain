import { useEffect, useState } from 'react';
import type {
  Apartment,
  CachedRoutesMap,
  Destination,
  RouteProfile,
} from '../types';
import { routeOnNetwork, type StreetNetwork } from '../lib/network';
import { buildProvisionalStraightRoute, getRouteProfile } from '../lib/routing';

interface UseActiveRouteOptions {
  activeApartment: Apartment | null;
  resolvedDestination: Destination | null;
  campusDestinationId: string;
  customCampusRoutes: Record<string, RouteProfile>;
  network: StreetNetwork | null;
  networkStatus: 'loading' | 'ready' | 'failed';
  preference: number;
  showsEveryday: boolean;
  showsDay: boolean;
  dayTourRoute: RouteProfile | null;
  activeEverydayRoute: RouteProfile | null;
  cachedRoutes: CachedRoutesMap;
  onResetHoverPoint: () => void;
}

export function useActiveRoute({
  activeApartment,
  resolvedDestination,
  campusDestinationId,
  customCampusRoutes,
  network,
  networkStatus,
  preference,
  showsEveryday,
  showsDay,
  dayTourRoute,
  activeEverydayRoute,
  cachedRoutes,
  onResetHoverPoint,
}: UseActiveRouteOptions) {
  const [activeRoute, setActiveRoute] = useState<RouteProfile | null>(null);
  const [routeLoading, setRouteLoading] = useState<boolean>(false);

  // Narrow dependencies so unrelated background routes or childcare loads never reset an active 3D walk
  const activeCustomCampusRoute =
    activeApartment && resolvedDestination?.id === campusDestinationId
      ? customCampusRoutes[activeApartment.id]
      : undefined;
  const specialRoute = showsDay ? dayTourRoute : showsEveryday ? activeEverydayRoute : undefined;

  useEffect(() => {
    if (!activeApartment || !resolvedDestination) {
      setActiveRoute(null);
      setRouteLoading(false);
      return;
    }

    onResetHoverPoint();

    if (networkStatus === 'loading') return;

    if (showsEveryday || showsDay) {
      setActiveRoute(specialRoute ?? null);
      setRouteLoading(false);
      return;
    }

    const stepFree = network
      ? routeOnNetwork(network, activeApartment, resolvedDestination, preference)
      : null;
    if (stepFree) {
      setActiveRoute(stepFree);
      setRouteLoading(false);
      return;
    }

    if (activeCustomCampusRoute) {
      setActiveRoute(activeCustomCampusRoute);
      setRouteLoading(false);
      return;
    }

    setActiveRoute(buildProvisionalStraightRoute(activeApartment, resolvedDestination));
    setRouteLoading(true);

    const controller = new AbortController();
    getRouteProfile(activeApartment, resolvedDestination, cachedRoutes, controller.signal)
      .then((profile) => {
        if (!controller.signal.aborted) {
          setActiveRoute(profile);
          setRouteLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setRouteLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [
    activeApartment,
    resolvedDestination,
    activeCustomCampusRoute,
    network,
    networkStatus,
    preference,
    showsEveryday,
    showsDay,
    specialRoute,
    cachedRoutes,
    onResetHoverPoint,
  ]);

  return { activeRoute, routeLoading };
}
