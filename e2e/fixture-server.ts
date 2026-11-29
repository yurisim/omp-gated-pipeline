import { startSwarmServer } from "../extensions/omp-swarm/server";
import { SwarmStore } from "../extensions/omp-swarm/state";

const store = new SwarmStore();
store.setGoal("Swarm end-state fixture");
store.registerMember({ id: "coordinator", name: "coordinator", role: "Coordinator", kind: "main" });
store.recordTaskBatch("Review", [
	{ name: "RevA", agent: "adversarial-reviewer" },
	{ name: "RevB", agent: "adversarial-reviewer-alt" },
]);
store.failSpawn("RevA", 'Error: Agent "RevA" is already owned by another session generation.');
for (const id of ["W1", "W2"]) {
	store.registerMember({ id, name: id, role: "Worker", kind: "sub" });
	store.completeMember(id, "ok");
	store.retireMember(id);
}

startSwarmServer(store, { port: Number(process.env.SWARM_E2E_PORT ?? "4791") });
