import { ensNormalize, isValidName } from '@ethersproject/hash';
import { BaseProvider, Resolver } from '@ethersproject/providers';
import { utils } from 'ethers';

/**
 * ethers v5 reads the ENS registry and then the resolver directly, which misses names on ENSv2.
 * Importing this file sends the ENS lookups of every provider, including the ones used inside
 * @usedapp/core and @davatar/react, through the ENS Universal Resolver instead.
 * See https://docs.ens.domains/web/ensv2-readiness
 */

// Same address on Mainnet and Sepolia
const UNIVERSAL_RESOLVER_ADDRESS = '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe';
const UNIVERSAL_RESOLVER_CHAIN_IDS = [1, 11155111];
const ETH_COIN_TYPE = 60;

const universalResolverAbi = new utils.Interface([
  'function reverse(bytes lookupAddress, uint256 coinType) view returns (string primary, address resolver, address reverseResolver)',
]);

class UniversalResolver extends Resolver {
  // Makes ethers wrap every record read in `resolve(bytes name, bytes data)`,
  // which the Universal Resolver answers for any name.
  supportsWildcard() {
    return Promise.resolve(true);
  }
}

const hasUniversalResolver = async (provider: BaseProvider) =>
  UNIVERSAL_RESOLVER_CHAIN_IDS.includes((await provider.getNetwork()).chainId);

const { getResolver, lookupAddress } = BaseProvider.prototype;

// Also used by `resolveName`
BaseProvider.prototype.getResolver = async function (this: BaseProvider, name) {
  if (!(await hasUniversalResolver(this))) return getResolver.call(this, name);
  if (!isValidName(name)) return null;

  return new UniversalResolver(this, UNIVERSAL_RESOLVER_ADDRESS, name);
};

BaseProvider.prototype.lookupAddress = async function (this: BaseProvider, addressOrPromise) {
  const address = await addressOrPromise;
  if (!(await hasUniversalResolver(this))) return lookupAddress.call(this, address);

  try {
    const result = await this.call({
      to: UNIVERSAL_RESOLVER_ADDRESS,
      data: universalResolverAbi.encodeFunctionData('reverse', [address, ETH_COIN_TYPE]),
      ccipReadEnabled: true,
    });
    const name = universalResolverAbi.decodeFunctionResult('reverse', result).primary;
    // The Universal Resolver does not reject unnormalized names, which can imitate another name
    return isValidName(name) && ensNormalize(name) === name ? name : null;
  } catch (error: any) {
    // Reverts if the name does not resolve back to the address
    if (error.code === utils.Logger.errors.CALL_EXCEPTION) return null;
    throw error;
  }
};
