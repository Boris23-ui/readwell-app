import { Router, type IRouter } from "express";
import healthRouter from "./health";
import quizRouter from "./quiz";
import extractRouter from "./extract";
import clipsRouter from "./clips";
import pdfRouter from "./pdf";
import storageRouter from "./storage";
import simplifyRouter from "./simplify";

import coachRouter from "./coach";
import adminRouter from "./admin";
import billingRouter from "./billing";
import familyRouter from "./family";

const router: IRouter = Router();

router.use(healthRouter);
router.use(quizRouter);
router.use(extractRouter);
router.use(clipsRouter);
router.use(pdfRouter);
router.use(storageRouter);
router.use(simplifyRouter);

router.use(coachRouter);
router.use(adminRouter);
router.use(billingRouter);
router.use(familyRouter);

export default router;

