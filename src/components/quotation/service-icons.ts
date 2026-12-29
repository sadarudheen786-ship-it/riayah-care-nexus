import type { ComponentType, SVGProps } from "react";
import {
  BedDouble,
  CalendarCheck,
  Car,
  FileSearch,
  FileText,
  FileType,
  HandHeart,
  Headset,
  HeartHandshake,
  Languages,
  Plane,
  PlaneLanding,
  Smartphone,
  Stamp,
  Stethoscope,
  TreePalm,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { MosqueIcon } from "@/components/icons/MosqueIcon";
import type { ServiceIcon } from "./quotation-text";

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

export const SERVICE_ICONS: Record<ServiceIcon, Icon> = {
  translator: Languages,
  support: Headset,
  opinion: Stethoscope,
  appointments: CalendarCheck,
  visa: Stamp,
  documents: FileText,
  airport: PlaneLanding,
  accommodation: BedDouble,
  family: Users,
  followUp: HeartHandshake,
  halalFood: UtensilsCrossed,
  mosque: MosqueIcon,
  secondOpinion: FileSearch,
  flights: Plane,
  transport: Car,
  translation: FileType,
  simCard: Smartphone,
  nurse: HandHeart,
  recovery: TreePalm,
};
