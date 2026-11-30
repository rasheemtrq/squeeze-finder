import Page from "@/app/(pages)/options/page";
import { asModal } from "../as-modal";

export const dynamic = "force-dynamic";

export default asModal(Page, { wide: true });
