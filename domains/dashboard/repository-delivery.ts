import { protectedProjectFileExists } from '../workflow-contract/protected-project-path.js';
import {
  inspectRepositoryDelivery,
  readRepositoryPlan,
  repositoryPlanFile,
} from '../workflow-contract/repository-plan.js';

/** Read only the selected workspace. Git inspection is opt-in even when a plan is present. */
export async function dashboardRepositoryPlan(
  projectRoot: string,
  workflow: 'classic' | 'native',
  change: string,
  inspect: boolean,
) {
  try {
    const file = repositoryPlanFile(workflow, change);
    if (!(await protectedProjectFileExists(projectRoot, file, { label: 'Repository plan' })))
      return;
    return inspect
      ? await inspectRepositoryDelivery(projectRoot, workflow, change)
      : await readRepositoryPlan(projectRoot, workflow, change);
  } catch {
    return { unavailable: true as const };
  }
}

export type DashboardRepositoryPlan = Awaited<ReturnType<typeof dashboardRepositoryPlan>>;
